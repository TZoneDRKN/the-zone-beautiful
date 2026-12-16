import { dirname } from "node:path";
import {
  ProjectQuoteScanner,
  scanSourceQuotes,
  type AutoQuoteHints,
  type ConfigLoader,
  type EditorFormattingFallback,
  type IgnoreResolver,
  type LanguageId,
  type ProjectMajorityDetails,
  type QuoteCategory,
  type ResolvedConfig
} from "@the-zone-beautiful/core";

export interface WorkspaceStateStore {
  get<T>(key: string, defaultValue?: T): T | undefined;
  update(key: string, value: unknown): Thenable<void> | Promise<void> | void;
}

const LEARNED_PREFIX = "theZoneBeautiful.learnedQuotes:";
const TRACKED_KEYS_KEY = "theZoneBeautiful.learnedWorkspaceKeys";

const ALL_CATEGORIES: readonly QuoteCategory[] = [
  "jsImports",
  "jsStrings",
  "jsxAttributes",
  "htmlAttributes",
  "cssStrings"
];

function getActiveAutoCategories(config: ResolvedConfig): QuoteCategory[] {
  const active: QuoteCategory[] = [];
  if (config.quotes === "auto") {
    active.push("jsImports", "jsStrings", "cssStrings");
  }
  if (config.jsxQuotes === "auto") {
    active.push("jsxAttributes");
  }
  if (config.htmlQuotes === "auto") {
    active.push("htmlAttributes");
  }
  return active;
}

function getStorageKey(workspaceKey?: string): string {
  return `${LEARNED_PREFIX}${workspaceKey ?? "__default__"}`;
}

/** Tracks per-document quote anchors and workspace quote preferences for VS Code. */
export class WorkspaceQuoteTracker {
  private readonly docSnapshots = new Map<string, AutoQuoteHints>();
  private readonly scanner = new ProjectQuoteScanner();

  constructor(private readonly store?: WorkspaceStateStore) {}

  recordOpenedDocument(uri: string, languageId: LanguageId, source: string): void {
    if (this.docSnapshots.has(uri)) {
      return;
    }
    const { anchors } = scanSourceQuotes(source, languageId);
    this.docSnapshots.set(uri, anchors);
  }

  closeDocument(uri: string): void {
    this.docSnapshots.delete(uri);
  }

  updateSnapshotAfterFormat(uri: string, languageId: LanguageId, formattedSource: string): void {
    const { anchors } = scanSourceQuotes(formattedSource, languageId);
    this.docSnapshots.set(uri, anchors);
  }

  invalidateProject(filePath?: string): void {
    this.scanner.invalidate(filePath);
  }

  async resetWorkspace(workspaceKey?: string): Promise<void> {
    this.scanner.invalidate();
    if (!this.store) {
      return;
    }
    if (workspaceKey !== undefined) {
      await this.store.update(getStorageKey(workspaceKey), undefined);
      return;
    }
    const keys = this.store.get<string[]>(TRACKED_KEYS_KEY) ?? [];
    for (const key of keys) {
      await this.store.update(key, undefined);
    }
    await this.store.update(TRACKED_KEYS_KEY, undefined);
    await this.store.update(getStorageKey(undefined), undefined);
  }

  async resolveAutoQuoteHints(opts: {
    readonly uri: string;
    readonly workspaceKey?: string | undefined;
    readonly projectRoot?: string | undefined;
    readonly languageId: LanguageId;
    readonly source: string;
    readonly config: ResolvedConfig;
    readonly configLoader: ConfigLoader;
    readonly ignoreResolver: IgnoreResolver;
    readonly explicitConfigPath?: string | undefined;
    readonly explicitIgnorePath?: string | undefined;
    readonly editorFormatting?: EditorFormattingFallback | undefined;
  }): Promise<AutoQuoteHints | undefined> {
    const activeCategories = getActiveAutoCategories(opts.config);
    if (activeCategories.length === 0 || opts.config.autoQuoteMode === "file") {
      return undefined;
    }

    const effectiveRoot =
      opts.projectRoot ??
      (opts.explicitConfigPath ? dirname(opts.explicitConfigPath) : undefined);

    const effectiveEditorFormatting: EditorFormattingFallback = opts.editorFormatting ?? {
      quotes: opts.config.quotes,
      jsxQuotes: opts.config.jsxQuotes,
      htmlQuotes: opts.config.htmlQuotes,
      autoQuoteMode: opts.config.autoQuoteMode
    };

    if (opts.config.autoQuoteMode === "project-majority") {
      if (!effectiveRoot) {
        return undefined;
      }
      return this.scanner.resolveProjectMajority({
        projectRoot: effectiveRoot,
        configLoader: opts.configLoader,
        ignoreResolver: opts.ignoreResolver,
        explicitConfigPath: opts.explicitConfigPath,
        explicitIgnorePath: opts.explicitIgnorePath,
        editorFormatting: effectiveEditorFormatting
      });
    }

    // project-follow
    const { anchors: currAnchors } = scanSourceQuotes(opts.source, opts.languageId);
    const prevAnchors = this.docSnapshots.get(opts.uri);
    if (prevAnchors === undefined) {
      this.docSnapshots.set(opts.uri, currAnchors);
    }

    const storageKey = getStorageKey(opts.workspaceKey);
    const stored = this.store?.get<AutoQuoteHints>(storageKey) ?? {};
    const learned: Partial<Record<QuoteCategory, "single" | "double">> = { ...stored };
    let dirty = false;

    const needsMajoritySeed =
      effectiveRoot !== undefined &&
      activeCategories.some(
        (cat) =>
          learned[cat] === undefined &&
          !(
            prevAnchors !== undefined &&
            prevAnchors[cat] !== undefined &&
            currAnchors[cat] !== undefined &&
            prevAnchors[cat] !== currAnchors[cat]
          )
      );

    let majorityDetails: ProjectMajorityDetails | undefined;
    if (needsMajoritySeed && effectiveRoot) {
      majorityDetails = await this.scanner.resolveProjectMajorityDetails({
        projectRoot: effectiveRoot,
        configLoader: opts.configLoader,
        ignoreResolver: opts.ignoreResolver,
        explicitConfigPath: opts.explicitConfigPath,
        explicitIgnorePath: opts.explicitIgnorePath,
        editorFormatting: effectiveEditorFormatting
      });
    }

    for (const cat of activeCategories) {
      const prevVal = prevAnchors?.[cat];
      const currVal = currAnchors[cat];

      if (prevVal !== undefined && currVal !== undefined && prevVal !== currVal) {
        learned[cat] = currVal;
        dirty = true;
      } else if (learned[cat] === undefined) {
        const voteTotal = majorityDetails
          ? majorityDetails.counts[cat].single + majorityDetails.counts[cat].double
          : 0;
        if (majorityDetails && voteTotal > 0 && majorityDetails.hints[cat] !== undefined) {
          learned[cat] = majorityDetails.hints[cat];
          dirty = true;
        } else if (currVal !== undefined) {
          learned[cat] = currVal;
          dirty = true;
        }
      }
    }

    if (dirty && this.store) {
      await this.store.update(storageKey, learned);
      const keys = new Set(this.store.get<string[]>(TRACKED_KEYS_KEY) ?? []);
      keys.add(storageKey);
      await this.store.update(TRACKED_KEYS_KEY, [...keys]);
    }

    const hints: AutoQuoteHints = {};
    for (const cat of ALL_CATEGORIES) {
      if (learned[cat] !== undefined) {
        hints[cat] = learned[cat];
      }
    }
    return Object.keys(hints).length > 0 ? hints : undefined;
  }
}

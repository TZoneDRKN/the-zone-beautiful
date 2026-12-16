import { access, readdir, readFile, stat } from "node:fs/promises";
import { extname, join, resolve } from "node:path";
import type { IgnoreResolver } from "../config/ignore.js";
import type { ConfigLoader } from "../config/loader.js";
import type { AutoQuoteHints, EditorFormattingFallback, QuoteCategory } from "../config/types.js";
import type { LanguageId } from "../plugin/types.js";
import { scanSourceQuotes, type SourceQuoteScanResult } from "./scanner.js";

const MAX_SCAN_FILES = 500;
const MAX_WALK_FILES = 5000;
const MAX_FILE_BYTES = 512 * 1024;

const SKIPPED_DIRS = new Set([
  "node_modules",
  ".git",
  "dist",
  "out",
  "build",
  "coverage",
  ".vscode-test",
  ".turbo",
  ".cache"
]);

const EXT_TO_LANGUAGE: Readonly<Record<string, LanguageId>> = {
  ".js": "javascript",
  ".mjs": "javascript",
  ".cjs": "javascript",
  ".jsx": "javascriptreact",
  ".ts": "typescript",
  ".mts": "typescript",
  ".cts": "typescript",
  ".tsx": "typescriptreact",
  ".html": "html",
  ".htm": "html",
  ".css": "css",
  ".scss": "scss"
};

interface CachedFileScan {
  readonly mtimeMs: number;
  readonly scan: SourceQuoteScanResult;
}

export interface ResolveProjectMajorityOptions {
  readonly projectRoot: string;
  readonly configLoader: ConfigLoader;
  readonly ignoreResolver: IgnoreResolver;
  readonly explicitConfigPath?: string | undefined;
  readonly explicitIgnorePath?: string | undefined;
  readonly editorFormatting?: EditorFormattingFallback | undefined;
}

async function collectProjectFiles(rootDir: string): Promise<string[]> {
  const results: string[] = [];
  const queue: string[] = [resolve(rootDir)];

  while (queue.length > 0 && results.length < MAX_WALK_FILES) {
    const current = queue.shift()!;
    let entries;
    try {
      entries = await readdir(current, { withFileTypes: true });
    } catch {
      continue;
    }

    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (results.length >= MAX_WALK_FILES) {
        break;
      }
      if (entry.isDirectory()) {
        if (!SKIPPED_DIRS.has(entry.name) && !entry.name.startsWith(".")) {
          queue.push(join(current, entry.name));
        }
        continue;
      }
      if (!entry.isFile()) {
        continue;
      }
      const ext = extname(entry.name).toLowerCase();
      if (EXT_TO_LANGUAGE[ext] !== undefined) {
        results.push(join(current, entry.name));
      }
    }
  }

  return results;
}

export interface ProjectMajorityDetails {
  readonly hints: AutoQuoteHints;
  readonly counts: Record<QuoteCategory, { single: number; double: number }>;
}

/** Bounded in-memory cached quote majority scanner across a workspace or repository root. */
export class ProjectQuoteScanner {
  private readonly fileCache = new Map<string, CachedFileScan>();
  private readonly projectCache = new Map<string, ProjectMajorityDetails>();

  invalidate(filePath?: string): void {
    if (filePath === undefined) {
      this.fileCache.clear();
      this.projectCache.clear();
      return;
    }
    const abs = resolve(filePath);
    this.fileCache.delete(abs);
    this.projectCache.clear();
  }

  async resolveProjectMajority(opts: ResolveProjectMajorityOptions): Promise<AutoQuoteHints> {
    const details = await this.resolveProjectMajorityDetails(opts);
    return details.hints;
  }

  async resolveProjectMajorityDetails(
    opts: ResolveProjectMajorityOptions
  ): Promise<ProjectMajorityDetails> {
    const absRoot = resolve(opts.projectRoot);
    try {
      await access(absRoot);
    } catch {
      return {
        hints: {},
        counts: {
          jsImports: { single: 0, double: 0 },
          jsStrings: { single: 0, double: 0 },
          jsxAttributes: { single: 0, double: 0 },
          htmlAttributes: { single: 0, double: 0 },
          cssStrings: { single: 0, double: 0 }
        }
      };
    }

    const cacheKey = JSON.stringify([
      absRoot,
      opts.explicitConfigPath ?? "",
      opts.explicitIgnorePath ?? "",
      opts.editorFormatting ?? null
    ]);
    const cachedProject = this.projectCache.get(cacheKey);
    if (cachedProject !== undefined) {
      return cachedProject;
    }

    const totals: Record<QuoteCategory, { single: number; double: number }> = {
      jsImports: { single: 0, double: 0 },
      jsStrings: { single: 0, double: 0 },
      jsxAttributes: { single: 0, double: 0 },
      htmlAttributes: { single: 0, double: 0 },
      cssStrings: { single: 0, double: 0 }
    };

    const files = await collectProjectFiles(absRoot);
    let keptCount = 0;
    for (const absFile of files) {
      if (keptCount >= MAX_SCAN_FILES) {
        break;
      }
      const ignored = await opts.ignoreResolver.isIgnored(absFile, {
        workspaceRoot: absRoot,
        explicitIgnorePath: opts.explicitIgnorePath,
        includeGitIgnore: true
      });
      if (ignored) {
        continue;
      }
      keptCount++;

      const ext = extname(absFile).toLowerCase();
      const languageId = EXT_TO_LANGUAGE[ext];
      if (!languageId) {
        continue;
      }

      let fileCfg;
      try {
        const res = await opts.configLoader.resolveConfig({
          filePath: absFile,
          workspaceRoot: absRoot,
          explicitConfigPath: opts.explicitConfigPath,
          editorFormatting: opts.editorFormatting
        });
        fileCfg = res.config;
      } catch {
        continue;
      }

      const usesProjectQuotes = fileCfg.quotes === "auto" && fileCfg.autoQuoteMode !== "file";
      const usesProjectJsx = fileCfg.jsxQuotes === "auto" && fileCfg.autoQuoteMode !== "file";
      const usesProjectHtml = fileCfg.htmlQuotes === "auto" && fileCfg.autoQuoteMode !== "file";

      if (!usesProjectQuotes && !usesProjectJsx && !usesProjectHtml) {
        continue;
      }

      let stats;
      try {
        stats = await stat(absFile);
      } catch {
        continue;
      }
      if (stats.size > MAX_FILE_BYTES) {
        continue;
      }

      let scan: SourceQuoteScanResult;
      const cached = this.fileCache.get(absFile);
      if (cached && cached.mtimeMs === stats.mtimeMs) {
        scan = cached.scan;
      } else {
        let content: string;
        try {
          content = await readFile(absFile, "utf8");
        } catch {
          continue;
        }
        scan = scanSourceQuotes(content, languageId);
        this.fileCache.set(absFile, { mtimeMs: stats.mtimeMs, scan });
      }

      if (usesProjectQuotes) {
        if (languageId !== "html" && languageId !== "css" && languageId !== "scss") {
          totals.jsImports.single += scan.counts.jsImports.single;
          totals.jsImports.double += scan.counts.jsImports.double;
          totals.jsStrings.single += scan.counts.jsStrings.single;
          totals.jsStrings.double += scan.counts.jsStrings.double;
        }
        if (languageId === "css" || languageId === "scss") {
          totals.cssStrings.single += scan.counts.cssStrings.single;
          totals.cssStrings.double += scan.counts.cssStrings.double;
        }
      }
      if (usesProjectJsx && (languageId === "javascriptreact" || languageId === "typescriptreact")) {
        totals.jsxAttributes.single += scan.counts.jsxAttributes.single;
        totals.jsxAttributes.double += scan.counts.jsxAttributes.double;
      }
      if (usesProjectHtml && languageId === "html") {
        totals.htmlAttributes.single += scan.counts.htmlAttributes.single;
        totals.htmlAttributes.double += scan.counts.htmlAttributes.double;
      }
    }

    const result: AutoQuoteHints = {
      jsImports: totals.jsImports.single > totals.jsImports.double ? "single" : "double",
      jsStrings: totals.jsStrings.single > totals.jsStrings.double ? "single" : "double",
      jsxAttributes: totals.jsxAttributes.single > totals.jsxAttributes.double ? "single" : "double",
      htmlAttributes: totals.htmlAttributes.single > totals.htmlAttributes.double ? "single" : "double",
      cssStrings: totals.cssStrings.single > totals.cssStrings.double ? "single" : "double"
    };

    const details: ProjectMajorityDetails = { hints: result, counts: totals };
    this.projectCache.set(cacheKey, details);
    return details;
  }
}

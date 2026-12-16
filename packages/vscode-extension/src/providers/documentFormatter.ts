import { dirname } from "node:path";
import {
  computeLineEdits,
  ConfigValidationError,
  formatDocument,
  type ConfigLoader,
  type FormatterRegistry,
  type IgnoreResolver,
  type LanguageId,
  type LineEdit
} from "@the-zone-beautiful/core";
import type { WorkspaceQuoteTracker } from "../quoteTracker.js";
import {
  readOperationalSettings,
  resolveDocumentFormattingContext,
  type VsCodeConfigLike
} from "../settings.js";
import type { DiagnosticsSink } from "../ui/diagnostics.js";

export interface DocumentAdapter {
  readonly uriScheme: string;
  readonly documentUri?: string | undefined;
  readonly filePath?: string | undefined;
  readonly workspaceFolderFsPath?: string | undefined;
  readonly languageId: LanguageId;
  readonly text: string;
}

export interface ProviderDependencies {
  readonly registry: FormatterRegistry;
  readonly configLoader: ConfigLoader;
  readonly ignoreResolver: IgnoreResolver;
  readonly workspaceConfig: VsCodeConfigLike;
  readonly diagnostics?: DiagnosticsSink | undefined;
  readonly quoteTracker?: WorkspaceQuoteTracker | undefined;
}

function formatErrLoc(
  fileLabel: string,
  line?: number,
  column?: number
): string {
  if (line !== undefined && column !== undefined) {
    return `${fileLabel}:${line}:${column}`;
  }
  if (line !== undefined) {
    return `${fileLabel}:${line}`;
  }
  return fileLabel;
}

export async function provideDocumentEdits(
  doc: DocumentAdapter,
  deps: ProviderDependencies
): Promise<LineEdit[]> {
  const operational = readOperationalSettings(deps.workspaceConfig, doc.workspaceFolderFsPath);
  if (!operational.enable) {
    return [];
  }

  const label = doc.filePath ?? `${doc.uriScheme}:${doc.languageId}`;

  let resolved;
  try {
    resolved = await resolveDocumentFormattingContext({
      uriScheme: doc.uriScheme,
      fsPath: doc.filePath,
      workspaceFolderFsPath: doc.workspaceFolderFsPath,
      workspaceConfig: deps.workspaceConfig,
      configLoader: deps.configLoader,
      ignoreResolver: deps.ignoreResolver
    });
  } catch (error) {
    const code = error instanceof ConfigValidationError ? "CONFIG_ERROR" : "CONFIG_ERROR";
    deps.diagnostics?.showError(`${label} ${code} - ${(error as Error).message}`);
    return [];
  }

  if (resolved.ignored) {
    deps.diagnostics?.logDebug(`Ignored "${label}" via .tzonebeautifulignore`);
    return [];
  }

  deps.diagnostics?.logDebug(
    `Formatting "${label}" (${doc.languageId}, config source: ${resolved.source})`
  );

  const projectRoot =
    resolved.source === "project" && resolved.configFilePath
      ? dirname(resolved.configFilePath)
      : doc.workspaceFolderFsPath;
  const workspaceKey = doc.workspaceFolderFsPath;
  const docKey = doc.documentUri ?? label;
  const autoQuoteHints = deps.quoteTracker
    ? await deps.quoteTracker.resolveAutoQuoteHints({
        uri: docKey,
        workspaceKey,
        projectRoot,
        languageId: doc.languageId,
        source: doc.text,
        config: resolved.config,
        configLoader: deps.configLoader,
        ignoreResolver: deps.ignoreResolver,
        explicitConfigPath: resolved.operational.configPath,
        explicitIgnorePath: resolved.operational.ignorePath,
        editorFormatting: resolved.editorFormatting
      })
    : undefined;

  const result = await formatDocument(deps.registry, {
    source: doc.text,
    filePath: doc.filePath,
    languageId: doc.languageId,
    config: resolved.config,
    ...(autoQuoteHints !== undefined ? { autoQuoteHints } : {})
  });

  if (!result.ok) {
    const loc = formatErrLoc(label, result.error.line, result.error.column);
    deps.diagnostics?.showError(`${loc} ${result.error.code} - ${result.error.message}`);
    return [];
  }

  deps.quoteTracker?.updateSnapshotAfterFormat(docKey, doc.languageId, result.formatted);

  deps.diagnostics?.clearStatus();
  if (result.warnings) {
    for (const warning of result.warnings) {
      const loc = formatErrLoc(label, warning.line, warning.column);
      deps.diagnostics?.logWarning(`${loc} ${warning.code}: ${warning.message}`);
    }
  }

  if (!result.changed) {
    return [];
  }

  return computeLineEdits(doc.text, result.formatted);
}

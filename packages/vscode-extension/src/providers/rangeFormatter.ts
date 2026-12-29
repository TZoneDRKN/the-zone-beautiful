import { dirname } from "node:path";
import {
  computeLineEdits,
  detectEndOfLine,
  formatDocument,
  type FormatContext,
  type LineEdit
} from "@the-zone-beautiful/core";
import {
  readOperationalSettings,
  resolveDocumentFormattingContext
} from "../settings.js";
import type { DocumentAdapter, ProviderDependencies } from "./documentFormatter.js";

function offsetToPosition(source: string, offset: number): { line: number; char: number } {
  const clamped = Math.max(0, Math.min(offset, source.length));
  let line = 0;
  let lineStart = 0;
  for (let i = 0; i < clamped; i++) {
    if (source.charCodeAt(i) === 10) {
      line++;
      lineStart = i + 1;
    }
  }
  return { line, char: clamped - lineStart };
}

export async function provideRangeEdits(
  doc: DocumentAdapter,
  rangeOffsets: { readonly startOffset: number; readonly endOffset: number },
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
    deps.diagnostics?.showError(`${label} CONFIG_ERROR - ${(error as Error).message}`);
    return [];
  }

  if (resolved.ignored) {
    return [];
  }

  const plugin = deps.registry.getByLanguageId(doc.languageId);
  if (!plugin || !plugin.findEnclosingRange) {
    return [];
  }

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

  const dummyCtx: FormatContext = {
    source: doc.text,
    ...(doc.filePath !== undefined ? { filePath: doc.filePath } : {}),
    languageId: doc.languageId,
    config: resolved.config,
    warnings: [],
    ...(autoQuoteHints !== undefined ? { autoQuoteHints } : {}),
    async formatEmbedded(targetLang, embeddedCode, opts) {
      const baseIndentLevel = opts?.baseIndentLevel ?? 0;
      const indentOutput = opts?.indentOutput === true;
      return formatDocument(deps.registry, {
        source: embeddedCode,
        languageId: targetLang,
        filePath: doc.filePath,
        config: {
          ...resolved.config,
          printWidth: indentOutput
            ? resolved.config.printWidth
            : Math.max(40, resolved.config.printWidth - baseIndentLevel * resolved.config.tabWidth),
          insertFinalNewline: false
        },
        ...(indentOutput ? { baseIndentLevel } : {}),
        ...(autoQuoteHints !== undefined || opts?.autoQuoteHints !== undefined
          ? { autoQuoteHints: { ...(autoQuoteHints ?? {}), ...(opts?.autoQuoteHints ?? {}) } }
          : {})
      });
    }
  };

  let parsed;
  try {
    await deps.registry.ensureInitialized(plugin);
    parsed = plugin.parse(doc.text, dummyCtx);
  } catch (error) {
    deps.diagnostics?.logInfo(
      `Range formatting skipped for "${label}": ${(error as Error).message}`
    );
    return [];
  }

  const match = plugin.findEnclosingRange(
    parsed,
    rangeOffsets.startOffset,
    rangeOffsets.endOffset,
    dummyCtx
  );
  if (!match) {
    return [];
  }

  const targetLang = match.embedded ? match.embedded.languageId : doc.languageId;
  const sliceStart = match.embedded ? match.embedded.startOffset : match.startOffset;
  const sliceEnd = match.embedded ? match.embedded.endOffset : match.endOffset;
  const rawSlice = doc.text.slice(sliceStart, sliceEnd);
  const eol = detectEndOfLine(doc.text);
  const baseIndentUnit = resolved.config.useTabs ? "\t" : " ".repeat(resolved.config.tabWidth);
  const startPos = offsetToPosition(doc.text, sliceStart);
  // An embedded block starts after its opening tag, which may span lines: align with the line of the tag.
  const anchor = match.embedded
    ? ([...doc.text.slice(0, sliceStart).matchAll(/<(?:script|style)\b/gi)].at(-1)?.index ?? sliceStart)
    : sliceStart;
  // The first line is outside the edit, so the rest of the block aligns with whatever it has.
  const lineIndent = /^[ \t]*/.exec(doc.text.slice(anchor - offsetToPosition(doc.text, anchor).char, anchor))![0];

  const rangeConfig = {
    ...resolved.config,
    // A selection is about layout: it never reorders code.
    sortImports: false,
    insertFinalNewline: false,
    endOfLine: eol === "\r\n" ? ("crlf" as const) : ("lf" as const)
  };

  const sliceSource = match.embedded ? rawSlice.trim() : rawSlice;
  if (match.embedded && sliceSource.length === 0) {
    return [];
  }
  const objectExpression = match.isExpressionOnly && sliceSource.startsWith("{");
  const sliceResult = await formatDocument(deps.registry, {
    source: match.isExpressionOnly ? `(${sliceSource});` : sliceSource,
    languageId: targetLang,
    filePath: doc.filePath,
    config: objectExpression ? { ...rangeConfig, printWidth: rangeConfig.printWidth + 2 } : rangeConfig,
    baseIndent: match.embedded ? lineIndent + baseIndentUnit : lineIndent,
    ...(autoQuoteHints !== undefined ? { autoQuoteHints } : {})
  });
  if (!sliceResult.ok) {
    return [];
  }
  let formattedReplacement = sliceResult.formatted;
  if (match.embedded) {
    formattedReplacement = `${eol}${formattedReplacement}${eol}${lineIndent}`;
  } else {
    if (formattedReplacement.startsWith(lineIndent)) {
      let body = formattedReplacement.slice(lineIndent.length);
      if (match.isExpressionOnly) {
        body = body.replace(/;$/, "");
        if (objectExpression) {
          if (!body.startsWith("(") || !body.endsWith(")")) return [];
          body = body.slice(1, -1);
        }
      }
      formattedReplacement = body;
    }
  }

  if (formattedReplacement === rawSlice) {
    deps.quoteTracker?.updateSnapshotAfterFormat(docKey, doc.languageId, doc.text);
    deps.diagnostics?.clearStatus();
    return [];
  }

  const nextFullText =
    doc.text.slice(0, sliceStart) + formattedReplacement + doc.text.slice(sliceEnd);
  if (plugin.verifyReparse) {
    try {
      const verified = plugin.verifyReparse(nextFullText, dummyCtx);
      if (verified.commentCount !== parsed.commentCount) {
        deps.diagnostics?.showError(
          `${label} COMMENT_COUNT_MISMATCH - Range formatting aborted because comment count changed.`
        );
        return [];
      }
    } catch (error) {
      deps.diagnostics?.showError(
        `${label} POST_FORMAT_PARSE_ERROR - ${(error as Error).message}`
      );
      return [];
    }
  }

  deps.quoteTracker?.updateSnapshotAfterFormat(docKey, doc.languageId, nextFullText);
  deps.diagnostics?.clearStatus();

  const subEdits = computeLineEdits(rawSlice, formattedReplacement);
  return subEdits.map((edit) => ({
    startLine: startPos.line + edit.startLine,
    startChar: edit.startLine === 0 ? startPos.char + edit.startChar : edit.startChar,
    endLine: startPos.line + edit.endLine,
    endChar: edit.endLine === 0 ? startPos.char + edit.endChar : edit.endChar,
    newText: edit.newText
  }));
}

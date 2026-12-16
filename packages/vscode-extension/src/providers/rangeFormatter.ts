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

function reindentFollowingLines(text: string, indentStr: string, eol: "\n" | "\r\n"): string {
  if (indentStr.length === 0) {
    return text;
  }
  const lines = text.split(/\r\n|\n/);
  if (lines.length <= 1) {
    return lines[0] ?? "";
  }
  const out = [lines[0] ?? ""];
  for (let i = 1; i < lines.length; i++) {
    const lineText = lines[i] ?? "";
    out.push(lineText.length > 0 ? `${indentStr}${lineText}` : "");
  }
  return out.join(eol);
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
      return formatDocument(deps.registry, {
        source: embeddedCode,
        languageId: targetLang,
        filePath: doc.filePath,
        config: {
          ...resolved.config,
          printWidth: Math.max(
            40,
            resolved.config.printWidth - (opts?.baseIndentLevel ?? 0) * resolved.config.tabWidth
          ),
          insertFinalNewline: false
        },
        ...(autoQuoteHints !== undefined || opts?.autoQuoteHints !== undefined
          ? { autoQuoteHints: { ...(autoQuoteHints ?? {}), ...(opts?.autoQuoteHints ?? {}) } }
          : {})
      });
    }
  };

  let parsed;
  try {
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
  const baseIndentStr = baseIndentUnit.repeat(match.baseIndentLevel);
  const effectivePrintWidth = Math.max(
    40,
    resolved.config.printWidth - match.baseIndentLevel * resolved.config.tabWidth
  );

  const rangeConfig = {
    ...resolved.config,
    printWidth: effectivePrintWidth,
    insertFinalNewline: false,
    endOfLine: eol === "\r\n" ? ("crlf" as const) : ("lf" as const)
  };

  let formattedReplacement: string;
  if (match.isExpressionOnly) {
    const wrapped = `const __tzb_expr__ = ${rawSlice};`;
    const wrappedRes = await formatDocument(deps.registry, {
      source: wrapped,
      languageId: targetLang,
      filePath: doc.filePath,
      config: rangeConfig,
      ...(autoQuoteHints !== undefined ? { autoQuoteHints } : {})
    });
    if (!wrappedRes.ok) {
      return [];
    }
    const extracted = wrappedRes.formatted.replace(/^const __tzb_expr__ =\s*/, "").replace(/;$/, "");
    formattedReplacement = reindentFollowingLines(extracted, baseIndentStr, eol);
  } else if (match.embedded) {
    const trimmed = rawSlice.trim();
    if (trimmed.length === 0) {
      return [];
    }
    const embRes = await formatDocument(deps.registry, {
      source: trimmed,
      languageId: targetLang,
      filePath: doc.filePath,
      config: rangeConfig,
      ...(autoQuoteHints !== undefined ? { autoQuoteHints } : {})
    });
    if (!embRes.ok) {
      return [];
    }
    const indentedLines = embRes.formatted
      .split(/\r\n|\n/)
      .map((line) => (line.length > 0 ? `${baseIndentStr}${line}` : ""))
      .join(eol);
    const parentIndent = baseIndentUnit.repeat(Math.max(0, match.baseIndentLevel - 1));
    formattedReplacement = `${eol}${indentedLines}${eol}${parentIndent}`;
  } else {
    const sliceRes = await formatDocument(deps.registry, {
      source: rawSlice,
      languageId: targetLang,
      filePath: doc.filePath,
      config: rangeConfig,
      ...(autoQuoteHints !== undefined ? { autoQuoteHints } : {})
    });
    if (!sliceRes.ok) {
      return [];
    }
    formattedReplacement = reindentFollowingLines(sliceRes.formatted, baseIndentStr, eol);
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

  const startPos = offsetToPosition(doc.text, sliceStart);
  const subEdits = computeLineEdits(rawSlice, formattedReplacement);
  return subEdits.map((edit) => ({
    startLine: startPos.line + edit.startLine,
    startChar: edit.startLine === 0 ? startPos.char + edit.startChar : edit.startChar,
    endLine: startPos.line + edit.endLine,
    endChar: edit.endLine === 0 ? startPos.char + edit.endChar : edit.endChar,
    newText: edit.newText
  }));
}

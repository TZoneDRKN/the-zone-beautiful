import type { AutoQuoteHints, ResolvedConfig } from "../config/types.js";
import { validatePartialFormattingOptions } from "../config/validator.js";
import { detectEndOfLine, printDocToString } from "../doc/printer.js";
import type { FormatterRegistry } from "./registry.js";
import type {
  FormatContext,
  FormatEmbeddedOptions,
  FormatError,
  FormatFailure,
  FormatResult,
  FormatWarning,
  LanguageId,
  ParsedUnit
} from "./types.js";

export interface FormatDocumentInput {
  readonly source: string;
  readonly languageId?: LanguageId | undefined;
  readonly filePath?: string | undefined;
  readonly config: ResolvedConfig;
  readonly autoQuoteHints?: AutoQuoteHints | undefined;
  readonly baseIndentLevel?: number | undefined;
  readonly baseIndent?: string | undefined;
  readonly embedded?: boolean | undefined;
}

function offsetToLineColumn(source: string, offset: number): { line: number; column: number } {
  const clamped = Math.max(0, Math.min(offset, source.length));
  let line = 1;
  let lastLineStart = 0;
  for (let i = 0; i < clamped; i++) {
    if (source.charCodeAt(i) === 10) {
      line++;
      lastLineStart = i + 1;
    }
  }
  return { line, column: clamped - lastLineStart + 1 };
}

function mapEmbeddedPosition(
  hostSource: string,
  rangeOffset: number | undefined,
  errLine: number | undefined,
  errColumn: number | undefined
): { line?: number; column?: number } {
  if (rangeOffset === undefined || errLine === undefined) {
    return {
      ...(errLine !== undefined ? { line: errLine } : {}),
      ...(errColumn !== undefined ? { column: errColumn } : {})
    };
  }
  const base = offsetToLineColumn(hostSource, rangeOffset);
  const mappedLine = base.line + (errLine - 1);
  const mappedColumn =
    errColumn !== undefined
      ? errLine === 1
        ? base.column + errColumn - 1
        : errColumn
      : undefined;

  return {
    line: mappedLine,
    ...(mappedColumn !== undefined ? { column: mappedColumn } : {})
  };
}

function extractLocation(err: unknown): { line?: number; column?: number; message: string } {
  if (typeof err === "object" && err !== null) {
    const rec = err as {
      message?: unknown;
      line?: unknown;
      column?: unknown;
      loc?: { line?: unknown; column?: unknown };
    };
    const message = typeof rec.message === "string" ? rec.message : String(err);
    const line =
      typeof rec.line === "number"
        ? rec.line
        : typeof rec.loc?.line === "number"
          ? rec.loc.line
          : undefined;
    const column =
      typeof rec.column === "number"
        ? rec.column
        : typeof rec.loc?.column === "number"
          ? rec.loc.column
          : undefined;
    return {
      message,
      ...(line !== undefined ? { line } : {}),
      ...(column !== undefined ? { column } : {})
    };
  }
  return { message: String(err) };
}

function makeFailure(source: string, error: FormatError): FormatFailure {
  return {
    ok: false,
    formatted: source,
    changed: false,
    error
  };
}

/** Executes the 6-stage fail-closed formatting pipeline. */
export async function formatDocument(
  registry: FormatterRegistry,
  input: FormatDocumentInput
): Promise<FormatResult> {
  const { source, filePath } = input;

  // Stage 1: Validate config and resolve language/plugin
  try {
    validatePartialFormattingOptions(input.config, "config");
  } catch (err) {
    return makeFailure(source, {
      code: "CONFIG_ERROR",
      message: (err as Error).message
    });
  }

  const languageId =
    input.languageId ?? (filePath !== undefined ? registry.inferLanguageId(filePath) : undefined);

  if (languageId === undefined) {
    return makeFailure(source, {
      code: "UNSUPPORTED_LANGUAGE",
      message:
        filePath !== undefined
          ? `No formatter registered for file "${filePath}".`
          : "Unable to determine target language."
    });
  }

  const plugin = registry.getByLanguageId(languageId);
  if (!plugin) {
    return makeFailure(source, {
      code: "UNSUPPORTED_LANGUAGE",
      message: `No plugin registered for language "${languageId}".`,
      languageId
    });
  }

  const warnings: FormatWarning[] = [];
  const ctx: FormatContext = {
    source,
    ...(filePath !== undefined ? { filePath } : {}),
    languageId,
    config: input.config,
    warnings,
    embedded: input.embedded,
    ...(input.autoQuoteHints !== undefined ? { autoQuoteHints: input.autoQuoteHints } : {}),
    async formatEmbedded(
      embeddedLang: LanguageId,
      code: string,
      opts?: FormatEmbeddedOptions
    ): Promise<FormatResult> {
      const baseIndentLevel = opts?.baseIndentLevel ?? 0;
      const indentOutput = Boolean(opts?.indentOutput && baseIndentLevel > 0);
      const effectivePrintWidth = indentOutput
        ? input.config.printWidth
        : Math.max(40, input.config.printWidth - baseIndentLevel * input.config.tabWidth);
      const embeddedConfig: ResolvedConfig = {
        ...input.config,
        printWidth: effectivePrintWidth,
        insertFinalNewline: false
      };
      const mergedHints: AutoQuoteHints | undefined =
        input.autoQuoteHints !== undefined || opts?.autoQuoteHints !== undefined
          ? { ...(input.autoQuoteHints ?? {}), ...(opts?.autoQuoteHints ?? {}) }
          : undefined;
      const embeddedResult = await formatDocument(registry, {
        source: code,
        languageId: embeddedLang,
        ...(filePath !== undefined ? { filePath } : {}),
        config: embeddedConfig,
        embedded: true,
        ...(mergedHints !== undefined ? { autoQuoteHints: mergedHints } : {}),
        // Output indented here must also carry the indentation of the document around it.
        ...(indentOutput
          ? { baseIndentLevel: (input.baseIndentLevel ?? 0) + baseIndentLevel, baseIndent: input.baseIndent }
          : {})
      });
      if (!embeddedResult.ok) {
        const mapped = mapEmbeddedPosition(
          source,
          opts?.rangeOffset,
          embeddedResult.error.line,
          embeddedResult.error.column
        );
        return {
          ...embeddedResult,
          error: {
            ...embeddedResult.error,
            ...mapped
          }
        };
      }
      return embeddedResult;
    }
  };

  // Stage 2: Plugin initialization & fail-closed input parse
  try {
    await registry.ensureInitialized(plugin);
  } catch (err) {
    const loc = extractLocation(err);
    return makeFailure(source, {
      code: "INTERNAL_ERROR",
      message: loc.message,
      languageId,
      ...(loc.line !== undefined ? { line: loc.line } : {}),
      ...(loc.column !== undefined ? { column: loc.column } : {})
    });
  }

  let parsed: ParsedUnit;
  try {
    parsed = plugin.parse(source, ctx);
  } catch (err) {
    const loc = extractLocation(err);
    return makeFailure(source, {
      code: "PARSE_ERROR",
      message: loc.message,
      languageId,
      ...(loc.line !== undefined ? { line: loc.line } : {}),
      ...(loc.column !== undefined ? { column: loc.column } : {})
    });
  }

  // Stage 3: AST-to-Doc printing & printed comment count assertion
  let printedDoc: Awaited<ReturnType<typeof plugin.printToDoc>>;
  try {
    printedDoc = await plugin.printToDoc(parsed, ctx);
  } catch (err) {
    const loc = extractLocation(err);
    return makeFailure(source, {
      code: "INTERNAL_ERROR",
      message: loc.message,
      languageId,
      ...(loc.line !== undefined ? { line: loc.line } : {}),
      ...(loc.column !== undefined ? { column: loc.column } : {})
    });
  }

  if (printedDoc.printedCommentCount !== parsed.commentCount) {
    return makeFailure(source, {
      code: "COMMENT_INTEGRITY_ERROR",
      message: `Comment count mismatch during print: expected ${parsed.commentCount}, printed ${printedDoc.printedCommentCount}.`,
      languageId
    });
  }

  // Stage 4: Doc-to-string rendering
  const detectedEol = detectEndOfLine(source);
  let formatted: string;
  try {
    formatted = printDocToString(
      printedDoc.doc,
      {
        ...input.config,
        initialIndentLevel: input.baseIndentLevel,
        initialIndent: input.baseIndent
      },
      detectedEol
    );
  } catch (err) {
    const loc = extractLocation(err);
    return makeFailure(source, {
      code: "INTERNAL_ERROR",
      message: loc.message,
      languageId,
      ...(loc.line !== undefined ? { line: loc.line } : {}),
      ...(loc.column !== undefined ? { column: loc.column } : {})
    });
  }

  // Stage 5: Post-format syntax re-parse guard & comment parity check
  let reparsed: { commentCount: number };
  try {
    reparsed = plugin.verifyReparse(formatted, ctx);
  } catch (err) {
    const loc = extractLocation(err);
    return makeFailure(source, {
      code: "POST_FORMAT_PARSE_ERROR",
      message: `Formatted output failed syntax verification: ${loc.message}`,
      languageId,
      ...(loc.line !== undefined ? { line: loc.line } : {}),
      ...(loc.column !== undefined ? { column: loc.column } : {})
    });
  }

  if (reparsed.commentCount !== parsed.commentCount) {
    return makeFailure(source, {
      code: "COMMENT_INTEGRITY_ERROR",
      message: `Comment count mismatch after re-parse: expected ${parsed.commentCount}, got ${reparsed.commentCount}.`,
      languageId
    });
  }

  // Stage 6: Return success
  return {
    ok: true,
    formatted,
    changed: formatted !== source,
    languageId,
    ...(warnings.length > 0 ? { warnings } : {})
  };
}

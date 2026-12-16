import { parse, type ParserOptions, type ParserPlugin } from "@babel/parser";
import type * as t from "@babel/types";
import type { LanguageId } from "@the-zone-beautiful/core";

export type AttachedComment = t.Comment & {
  readonly id: number;
};

export interface JsParsedAst {
  readonly file: t.File;
  readonly usedLegacyDecorators: boolean;
}

export class JsSyntaxError extends Error {
  readonly line: number;
  readonly column: number;

  constructor(message: string, line: number, column: number) {
    super(message);
    this.name = "JsSyntaxError";
    this.line = line;
    this.column = column;
  }
}

function isDeclarationPath(filePath?: string): boolean {
  if (filePath === undefined) {
    return false;
  }
  const lower = filePath.toLowerCase();
  return lower.endsWith(".d.ts") || lower.endsWith(".d.mts") || lower.endsWith(".d.cts");
}

function isForcedModulePath(filePath?: string): boolean {
  if (filePath === undefined) {
    return false;
  }
  const lower = filePath.toLowerCase();
  return lower.endsWith(".mjs") || lower.endsWith(".mts");
}

function buildPlugins(
  languageId: LanguageId,
  filePath: string | undefined,
  legacyDecorators: boolean
): ParserPlugin[] {
  const decoratorPlugin: ParserPlugin = legacyDecorators ? "decorators-legacy" : "decorators";
  const base: ParserPlugin[] = [
    decoratorPlugin,
    "decoratorAutoAccessors",
    "importAttributes",
    "explicitResourceManagement"
  ];

  switch (languageId) {
    case "javascript":
    case "javascriptreact":
      return ["jsx", ...base];
    case "typescript": {
      const dts = isDeclarationPath(filePath);
      return [dts ? ["typescript", { dts: true }] : "typescript", ...base];
    }
    case "typescriptreact":
      return ["typescript", "jsx", ...base];
    default:
      return base;
  }
}

function createParserOptions(
  languageId: LanguageId,
  filePath: string | undefined,
  legacyDecorators: boolean,
  collectRanges = true,
  collectTokens = true
): ParserOptions {
  return {
    sourceType: isForcedModulePath(filePath) ? "module" : "unambiguous",
    errorRecovery: false,
    ranges: collectRanges,
    tokens: collectTokens,
    attachComment: false,
    createParenthesizedExpressions: false,
    allowReturnOutsideFunction: Boolean(filePath?.toLowerCase().endsWith(".cjs")),
    plugins: buildPlugins(languageId, filePath, legacyDecorators)
  };
}

function toJsSyntaxError(err: unknown): JsSyntaxError {
  const rec = err as { message?: string; loc?: { line?: number; column?: number } };
  const line = typeof rec.loc?.line === "number" ? rec.loc.line : 1;
  const column = typeof rec.loc?.column === "number" ? rec.loc.column + 1 : 1;
  return new JsSyntaxError(rec.message ?? String(err), line, column);
}

/** Parses JS/JSX/TS/TSX source with strict Babel plugin isolation and legacy decorator fallback. */
export function parseJsSource(
  source: string,
  languageId: LanguageId,
  filePath?: string,
  forceLegacyDecorators?: boolean,
  options?: { readonly collectTokens?: boolean | undefined }
): JsParsedAst {
  const collectRanges = options?.collectTokens ?? true;
  const collectTokens = collectRanges;
  if (forceLegacyDecorators) {
    try {
      const file = parse(
        source,
        createParserOptions(languageId, filePath, true, collectRanges, collectTokens)
      );
      return { file, usedLegacyDecorators: true };
    } catch (err) {
      throw toJsSyntaxError(err);
    }
  }

  try {
    const file = parse(
      source,
      createParserOptions(languageId, filePath, false, collectRanges, collectTokens)
    );
    return { file, usedLegacyDecorators: false };
  } catch (primaryErr) {
    if (source.includes("@")) {
      try {
        const file = parse(
          source,
          createParserOptions(languageId, filePath, true, collectRanges, collectTokens)
        );
        return { file, usedLegacyDecorators: true };
      } catch {
        // Fall through to report the primary syntax error
      }
    }
    throw toJsSyntaxError(primaryErr);
  }
}

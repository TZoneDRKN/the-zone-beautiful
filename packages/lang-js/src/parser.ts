import { parse, type ParserOptions, type ParserPlugin } from "@babel/parser";
import * as t from "@babel/types";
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

interface SourceToken {
  readonly start: number;
  readonly end: number;
  readonly loc: t.SourceLocation;
  readonly type: string | { readonly label?: string };
}

/** What a statement cannot start with safely when the one above has no semicolon. */
const ASI_GUARDED = /^[([`+\-/<]/;

/**
 * In `;[1].map(f)` the semicolon guards the line it opens. Babel ends the statement above there,
 * which would make a second format read the source differently, so that statement is cut back.
 */
function detachGuardSemicolons(file: t.File, source: string): void {
  const tokens = ((file as unknown as { tokens?: SourceToken[] }).tokens ?? []).filter(
    (token) => token.type !== "CommentLine" && token.type !== "CommentBlock"
  );
  /** Keyed by where the semicolon ends. */
  const guards = new Map<number, { readonly semicolon: SourceToken; readonly before: SourceToken }>();
  for (let i = 1; i < tokens.length - 1; i++) {
    const [before, semicolon, next] = [tokens[i - 1]!, tokens[i]!, tokens[i + 1]!];
    if (source.charCodeAt(semicolon.start) !== 59 /* ; */) {
      continue;
    }
    const above = source.slice(before.end, semicolon.start);
    if (!above.includes("\n")) {
      continue;
    }
    const following = source.slice(next.start, next.end);
    const guardsNext =
      !source.slice(semicolon.end, next.start).includes("\n") && ASI_GUARDED.test(following);
    // With a comment in between, keeping the `;` above would pull the comment into that statement.
    if (guardsNext || (/\/[/*]/.test(above) && following !== "else" && following !== "while")) {
      guards.set(semicolon.end, { semicolon, before });
    }
  }
  if (guards.size === 0) {
    return;
  }

  const owners: t.Node[] = [];
  t.traverseFast(file, (node) => {
    const guard = guards.get(node.end ?? -1);
    if (!guard) {
      return;
    }
    if (node.start === guard.semicolon.start) {
      // The semicolon is a statement of its own, such as the body of `while (x)`.
      guards.delete(guard.semicolon.end);
    } else if (t.isStatement(node) || node.type === "Directive") {
      owners.push(node);
    }
  });
  for (const node of owners) {
    const guard = guards.get(node.end!);
    if (guard) {
      node.end = guard.before.end;
      node.loc!.end = guard.before.loc.end;
    }
  }
}

function parseStrict(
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

/** Parses JS/JSX/TS/TSX source with strict Babel plugin isolation and legacy decorator fallback. */
export function parseJsSource(
  source: string,
  languageId: LanguageId,
  filePath?: string,
  forceLegacyDecorators?: boolean,
  options?: { readonly collectTokens?: boolean | undefined }
): JsParsedAst {
  const parsed = parseStrict(source, languageId, filePath, forceLegacyDecorators, options);
  detachGuardSemicolons(parsed.file, source);
  return parsed;
}

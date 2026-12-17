import postcss, { type Node, type Root } from "postcss";
import postcssScss from "postcss-scss";

export class CssSyntaxError extends Error {
  public readonly line: number;
  public readonly column: number;

  constructor(message: string, line = 1, column = 1) {
    super(message);
    this.name = "CssSyntaxError";
    this.line = line;
    this.column = column;
  }
}

export interface CssParsedAst {
  root: Root;
  isScss: boolean;
  commentCount: number;
}

/** Returns `rawsObj.scss` in SCSS mode (preserving `//` comments) or `rawsObj.raw`. */
export function getRawCssString(
  rawObj: { raw?: string; scss?: string } | undefined,
  isScss: boolean
): string | undefined {
  return (isScss ? rawObj?.scss : undefined) ?? rawObj?.raw;
}

function skipScssInterpolation(raw: string, startIdx: number): number {
  let i = startIdx + 2;
  let depth = 1;
  while (i < raw.length && depth > 0) {
    const ch = raw[i];
    if (ch === "'" || ch === '"') {
      const q = ch;
      i++;
      while (i < raw.length) {
        if (raw[i] === "\\") {
          i += 2;
          continue;
        }
        if (raw[i] === "#" && raw[i + 1] === "{") {
          i = skipScssInterpolation(raw, i);
          continue;
        }
        if (raw[i] === q) {
          i++;
          break;
        }
        i++;
      }
      continue;
    }
    if (ch === "{") depth++;
    else if (ch === "}") depth--;
    i++;
  }
  return i;
}

/**
 * Counts CSS block comments and (in SCSS mode) inline `//` comments inside a
 * PostCSS raw string while respecting quoted strings and unquoted `url(...)`.
 */
export function countRawCssComments(raw: string | undefined, isScss: boolean): number {
  if (!raw) {
    return 0;
  }

  let count = 0;
  let i = 0;
  let inSingle = false;
  let inDouble = false;

  while (i < raw.length) {
    const ch = raw[i];
    const next = raw[i + 1];

    if (inSingle) {
      if (ch === "\\") {
        i += 2;
        continue;
      }
      if (isScss && ch === "#" && next === "{") {
        i = skipScssInterpolation(raw, i);
        continue;
      }
      if (ch === "'") {
        inSingle = false;
      }
      i++;
      continue;
    }

    if (inDouble) {
      if (ch === "\\") {
        i += 2;
        continue;
      }
      if (isScss && ch === "#" && next === "{") {
        i = skipScssInterpolation(raw, i);
        continue;
      }
      if (ch === '"') {
        inDouble = false;
      }
      i++;
      continue;
    }

    if (ch === "'") {
      inSingle = true;
      i++;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      i++;
      continue;
    }

    // Protect unquoted url(...) so http:// inside url() is never treated as a comment.
    if (
      (ch === "u" || ch === "U") &&
      raw.slice(i, i + 4).toLowerCase() === "url("
    ) {
      i += 4;
      let urlQuote: string | null = null;
      let parenDepth = 1;
      while (i < raw.length && parenDepth > 0) {
        const uCh = raw[i];
        if (uCh === "\\") {
          i += 2;
          continue;
        }
        if (urlQuote) {
          if (uCh === urlQuote) {
            urlQuote = null;
          }
        } else if (uCh === "/" && raw[i + 1] === "*") {
          const end = raw.indexOf("*/", i + 2);
          i = end === -1 ? raw.length : end + 2;
          continue;
        } else if (uCh === "'" || uCh === '"') {
          urlQuote = uCh;
        } else if (uCh === "(") {
          parenDepth++;
        } else {
          if (uCh === ")") parenDepth--;
        }
        i++;
      }
      continue;
    }

    if (ch === "/" && next === "*") {
      count++;
      i += 2;
      while (i < raw.length && !(raw[i] === "*" && raw[i + 1] === "/")) {
        i++;
      }
      i += 2;
      continue;
    }

    if (isScss && ch === "/" && next === "/") {
      count++;
      i += 2;
      while (i < raw.length && raw[i] !== "\n") {
        i++;
      }
      continue;
    }

    i++;
  }

  return count;
}

export function countCommentsInCssRoot(root: Root, isScss: boolean): number {
  let count = 0;

  root.walk((node: Node) => {
    if (node.type === "comment") {
      count++;
      return;
    }

    if (node.type === "rule") {
      count += countRawCssComments(getRawCssString(node.raws.selector, isScss), isScss);
      count += countRawCssComments(node.raws.between, isScss);
      return;
    }

    if (node.type === "decl") {
      count += countRawCssComments(getRawCssString(node.raws.value, isScss), isScss);
      count += countRawCssComments(node.raws.between, isScss);
      if (typeof node.raws.important === "string") {
        count += countRawCssComments(node.raws.important, isScss);
      }
      return;
    }

    if (node.type === "atrule") {
      count += countRawCssComments(getRawCssString(node.raws.params, isScss), isScss);
      count += countRawCssComments(node.raws.between, isScss);
      count += countRawCssComments(node.raws.afterName, isScss);
    }
  });

  return count;
}

function findDisallowedLineComment(source: string): { line: number; column: number } | null {
  let i = 0;
  let line = 1;
  let lineStart = 0;
  let statementStart = 0;
  let inSingle = false;
  let inDouble = false;

  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];

    if (ch === "\n") {
      line++;
      lineStart = i + 1;
      i++;
      continue;
    }

    if (inSingle) {
      if (ch === "\\") {
        i += 2;
        continue;
      }
      if (ch === "'") {
        inSingle = false;
      }
      i++;
      continue;
    }

    if (inDouble) {
      if (ch === "\\") {
        i += 2;
        continue;
      }
      if (ch === '"') {
        inDouble = false;
      }
      i++;
      continue;
    }

    if (ch === "'") {
      inSingle = true;
      i++;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      i++;
      continue;
    }

    if ((ch === "u" || ch === "U") && source.slice(i, i + 4).toLowerCase() === "url(") {
      i += 4;
      let urlQuote: string | null = null;
      let parenDepth = 1;
      while (i < source.length && parenDepth > 0) {
        const uCh = source[i];
        if (uCh === "\n") {
          line++;
          lineStart = i + 1;
        }
        if (urlQuote) {
          if (uCh === "\\") {
            i += 2;
            continue;
          }
          if (uCh === urlQuote) {
            urlQuote = null;
          }
        } else {
          if (uCh === "/" && source[i + 1] === "*") {
            i += 2;
            while (i < source.length && !(source[i] === "*" && source[i + 1] === "/")) {
              if (source[i] === "\n") {
                line++;
                lineStart = i + 1;
              }
              i++;
            }
            i += 2;
            continue;
          }
          if (uCh === "'" || uCh === '"') {
            urlQuote = uCh;
          } else if (uCh === "(") {
            parenDepth++;
          } else if (uCh === ")") {
            parenDepth--;
            if (parenDepth === 0) {
              i++;
              break;
            }
          }
        }
        i++;
      }
      continue;
    }

    if (ch === "/" && next === "*") {
      i += 2;
      while (i < source.length && !(source[i] === "*" && source[i + 1] === "/")) {
        if (source[i] === "\n") {
          line++;
          lineStart = i + 1;
        }
        i++;
      }
      i += 2;
      continue;
    }

    if (ch === "/" && next === "/") {
      // A declaration colon is distinct from the colon in a URI within its value.
      const declarationPrefix = source.slice(statementStart, i);
      if (/^\s*[\w-]+\s*:[\s\S]*?(?<![\w+.-])[A-Za-z][A-Za-z0-9+.-]*:$/.test(declarationPrefix) &&
        source[i + 2] !== undefined && !/\s/.test(source[i + 2]!)) {
        i += 2;
        continue;
      }
      return { line, column: i - lineStart + 1 };
    }

    if (ch === "{" || ch === "}" || ch === ";") {
      statementStart = i + 1;
    }
    i++;
  }

  return null;
}

export function parseCssSource(source: string, languageId: "css" | "scss"): CssParsedAst {
  const isScss = languageId === "scss";
  if (!isScss) {
    const disallowed = findDisallowedLineComment(source);
    if (disallowed) {
      throw new CssSyntaxError(
        "Single-line // comments are not allowed in CSS",
        disallowed.line,
        disallowed.column
      );
    }
  }
  let root: Root;
  try {
    root = isScss ? postcssScss.parse(source) : postcss.parse(source);
  } catch (error) {
    const err = error as { reason?: string; message?: string; line?: number; column?: number };
    throw new CssSyntaxError(
      err.reason ?? err.message ?? "CSS syntax error",
      err.line ?? 1,
      err.column ?? 1
    );
  }

  root.walk((node) => {
    if (node.type === "decl") {
      // Allow empty whitespace in CSS custom properties (--foo: ;) per CSS Variables Level 1,
      // while failing closed on malformed standard declarations like `color: ;`.
      if (!node.prop.startsWith("--") && node.value.trim().length === 0) {
        throw new CssSyntaxError(
          `Declaration "${node.prop}" is missing a value`,
          node.source?.start?.line ?? 1,
          node.source?.start?.column ?? 1
        );
      }
    }
  });

  const commentCount = countCommentsInCssRoot(root, isScss);
  return { root, isScss, commentCount };
}

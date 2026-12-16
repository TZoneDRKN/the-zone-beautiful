export type CssValueTokenType =
  | "word"
  | "string"
  | "function"
  | "function-open"
  | "comment"
  | "operator"
  | "comma"
  | "interpolation"
  | "paren";

export interface CssValueToken {
  type: CssValueTokenType;
  raw: string;
  hasNewlineBefore: boolean;
}

function consumeScssInterp(rawValue: string, startIdx: number): number {
  let i = startIdx + 2;
  let depth = 1;
  while (i < rawValue.length && depth > 0) {
    const ic = rawValue[i];
    if (ic === "'" || ic === '"') {
      i = consumeQuotedString(rawValue, i, true);
      continue;
    }
    if (ic === "{") {
      depth++;
    } else if (ic === "}") {
      depth--;
    }
    i++;
  }
  return i;
}

function consumeQuotedString(rawValue: string, startIdx: number, isScss: boolean): number {
  const quote = rawValue[startIdx]!;
  let i = startIdx + 1;
  while (i < rawValue.length) {
    if (rawValue[i] === "\\") {
      i += 2;
      continue;
    }
    if (isScss && rawValue[i] === "#" && rawValue[i + 1] === "{") {
      i = consumeScssInterp(rawValue, i);
      continue;
    }
    if (rawValue[i] === quote) {
      i++;
      break;
    }
    i++;
  }
  return i;
}

/**
 * Tokenizes a CSS or SCSS property value / at-rule parameter string while
 * preserving `url(...)`, quoted strings, `#{...}` interpolations, and comments intact.
 */
export function tokenizeCssValue(rawValue: string, isScss: boolean): CssValueToken[] {
  const tokens: CssValueToken[] = [];
  let i = 0;
  let pendingNewline = false;

  const push = (type: CssValueTokenType, raw: string): void => {
    tokens.push({ type, raw, hasNewlineBefore: pendingNewline });
    pendingNewline = false;
  };

  while (i < rawValue.length) {
    const ch = rawValue[i];
    const next = rawValue[i + 1];

    if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n") {
      if (ch === "\n") {
        pendingNewline = true;
      }
      i++;
      continue;
    }

    // Block comment
    if (ch === "/" && next === "*") {
      const start = i;
      i += 2;
      while (i < rawValue.length && !(rawValue[i] === "*" && rawValue[i + 1] === "/")) {
        i++;
      }
      i = Math.min(rawValue.length, i + 2);
      push("comment", rawValue.slice(start, i));
      continue;
    }

    // SCSS line comment
    if (isScss && ch === "/" && next === "/") {
      const start = i;
      i += 2;
      while (i < rawValue.length && rawValue[i] !== "\n") {
        i++;
      }
      push("comment", rawValue.slice(start, i).replace(/\r$/, ""));
      continue;
    }

    // Quoted string (respecting SCSS #{...} interpolations)
    if (ch === "'" || ch === '"') {
      const start = i;
      i = consumeQuotedString(rawValue, i, isScss);
      push("string", rawValue.slice(start, i));
      continue;
    }

    // Comma
    if (ch === ",") {
      push("comma", ",");
      i++;
      continue;
    }

    // Grouping parens (SCSS lists/maps like `(a: 1, b: 2)`)
    if (ch === "(" || ch === ")") {
      push("paren", ch);
      i++;
      continue;
    }

    // Binary operators surrounded by whitespace (keep unary +1/+10px attached as a word token)
    const prevTok = tokens[tokens.length - 1];
    const isUnaryPlus =
      ch === "+" &&
      next !== undefined &&
      /[0-9.]/.test(next) &&
      (!prevTok ||
        prevTok.type === "operator" ||
        prevTok.type === "comma" ||
        prevTok.type === "function-open" ||
        (prevTok.type === "paren" && prevTok.raw === "("));
    if (ch === "/" || ch === "*" || (ch === "+" && !isUnaryPlus)) {
      push("operator", ch);
      i++;
      continue;
    }

    // Consume word/function/interpolation atom (`url(...)`, `calc(`, `#{$var}-name`)
    const start = i;
    let isInterpolation = false;
    let isFunction = false;
    let emittedFunctionOpen = false;

    while (i < rawValue.length) {
      const c = rawValue[i];
      const n = rawValue[i + 1];

      if (c === "'" || c === '"') {
        i = consumeQuotedString(rawValue, i, isScss);
        continue;
      }

      if (c === "#" && n === "{") {
        isInterpolation = true;
        i = consumeScssInterp(rawValue, i);
        continue;
      }

      if (c === "(") {
        const prefix = rawValue.slice(start, i);
        if (prefix.toLowerCase() === "url") {
          let probe = i + 1;
          while (
            probe < rawValue.length &&
            (rawValue[probe] === " " ||
              rawValue[probe] === "\t" ||
              rawValue[probe] === "\r" ||
              rawValue[probe] === "\n")
          ) {
            probe++;
          }
          const firstArgChar = rawValue[probe];
          if (firstArgChar !== "'" && firstArgChar !== '"') {
            // Unquoted url(...) stays a single verbatim token so unquoted URLs are never altered.
            isFunction = true;
            i++;
            let depth = 1;
            while (i < rawValue.length && depth > 0) {
              const fc = rawValue[i];
              if (fc === "\\") {
                i += 2;
                continue;
              }
              if (fc === "/" && rawValue[i + 1] === "*") {
                i += 2;
                while (i < rawValue.length && !(rawValue[i] === "*" && rawValue[i + 1] === "/")) {
                  i++;
                }
                i = Math.min(rawValue.length, i + 2);
                continue;
              }
              if (fc === "(") {
                depth++;
              } else if (fc === ")") {
                depth--;
              }
              i++;
            }
            continue;
          }
        }

        i++;
        push("function-open", rawValue.slice(start, i));
        emittedFunctionOpen = true;
        break;
      }

      if (
        c === " " ||
        c === "\t" ||
        c === "\r" ||
        c === "\n" ||
        c === "," ||
        c === ")"
      ) {
        break;
      }

      if (c === "/" && (n === "*" || (isScss && n === "/"))) {
        break;
      }

      i++;
    }

    if (!emittedFunctionOpen) {
      const slice = rawValue.slice(start, i);
      push(isInterpolation ? "interpolation" : isFunction ? "function" : "word", slice);
    }
  }

  return tokens;
}

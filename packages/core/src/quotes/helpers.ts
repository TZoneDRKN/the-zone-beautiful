import type { QuoteChoice, QuoteMode } from "../config/types.js";

export const REGEX_PREV_KEYWORDS: ReadonlySet<string> = new Set([
  "return", "case", "throw", "in", "of", "typeof", "void", "delete", "yield", "await", "else", "do"
]);

/** Decodes escapes of the enclosing quote character without altering escape intent of other chars. */
export function decodeOuterQuoteEscapes(innerRaw: string, outerQuote: '"' | "'"): string {
  if (!innerRaw.includes("\\")) {
    return innerRaw;
  }
  let out = "";
  for (let i = 0; i < innerRaw.length; i++) {
    const ch = innerRaw[i]!;
    if (ch === "\\" && i + 1 < innerRaw.length) {
      const next = innerRaw[i + 1]!;
      if (next === outerQuote) {
        out += outerQuote;
      } else if (next === "\\") {
        // Keep a single non-quote char so trailing quotes after \\ are recognized accurately
        out += "\\\\";
      } else {
        out += ch + next;
      }
      i++;
      continue;
    }
    out += ch;
  }
  return out;
}

/** Chooses the delimiter producing the fewest escapes for a desired target quote. */
export function chooseSmartQuote(innerDecoded: string, desired: QuoteChoice): QuoteChoice {
  const desiredChar = desired === "double" ? '"' : "'";
  const alternateChar = desired === "double" ? "'" : '"';
  const hasDesired = innerDecoded.includes(desiredChar);
  const hasAlternate = innerDecoded.includes(alternateChar);
  if (hasDesired && !hasAlternate) {
    return desired === "double" ? "single" : "double";
  }
  return desired;
}

/**
 * Returns true when a string's current outer quote was forced solely to avoid escaping
 * the opposite quote character (meaning it carries no stylistic preference for "auto" detection).
 */
export function isNeutralQuoteContent(innerDecoded: string, outerQuote: '"' | "'"): boolean {
  const oppositeChar = outerQuote === '"' ? "'" : '"';
  return innerDecoded.includes(oppositeChar) && !innerDecoded.includes(outerQuote);
}

/** Rewrites a quoted JS/CSS string literal using fewest-escapes quote normalization. */
export function rewriteStringLiteralWithSmartQuotes(
  raw: string,
  desiredMode: Exclude<QuoteMode, "auto">
): string {
  if (desiredMode === "preserve" || raw.length < 2) {
    return raw;
  }
  const current = raw[0]!;
  if (current !== '"' && current !== "'") {
    return raw;
  }
  const inner = raw.slice(1, -1);
  const decoded = decodeOuterQuoteEscapes(inner, current);
  const targetChoice = chooseSmartQuote(decoded, desiredMode);
  const desired = targetChoice === "double" ? '"' : "'";
  if (current === desired) {
    return raw;
  }

  let rebuilt = "";
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i]!;
    if (ch === "\\") {
      const next = inner[i + 1];
      if (next === current) {
        rebuilt += current;
        i++;
      } else if (next !== undefined) {
        rebuilt += "\\" + next;
        i++;
      } else {
        rebuilt += "\\";
      }
    } else if (ch === desired) {
      rebuilt += "\\" + desired;
    } else {
      rebuilt += ch;
    }
  }
  return `${desired}${rebuilt}${desired}`;
}

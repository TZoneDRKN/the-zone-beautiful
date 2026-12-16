import type { AutoQuoteHints, QuoteCategory, QuoteChoice } from "../config/types.js";
import type { LanguageId } from "../plugin/types.js";
import { decodeOuterQuoteEscapes, isNeutralQuoteContent } from "./helpers.js";

export interface CategoryQuoteCounts {
  single: number;
  double: number;
}

export interface SourceQuoteScanResult {
  readonly anchors: AutoQuoteHints;
  readonly counts: Record<QuoteCategory, CategoryQuoteCounts>;
}

function createEmptyCounts(): Record<QuoteCategory, CategoryQuoteCounts> {
  return {
    jsImports: { single: 0, double: 0 },
    jsStrings: { single: 0, double: 0 },
    jsxAttributes: { single: 0, double: 0 },
    htmlAttributes: { single: 0, double: 0 },
    cssStrings: { single: 0, double: 0 }
  };
}

function recordQuote(
  anchors: AutoQuoteHints,
  counts: Record<QuoteCategory, CategoryQuoteCounts>,
  category: QuoteCategory,
  outerQuote: '"' | "'",
  innerRaw: string
): void {
  const decoded = decodeOuterQuoteEscapes(innerRaw, outerQuote);
  if (isNeutralQuoteContent(decoded, outerQuote)) {
    return;
  }
  const choice: QuoteChoice = outerQuote === "'" ? "single" : "double";
  if (anchors[category] === undefined) {
    anchors[category] = choice;
  }
  counts[category][choice]++;
}

function scanQuotedString(source: string, startQuoteIdx: number): { endIdx: number; innerRaw: string } {
  const quote = source[startQuoteIdx]!;
  let i = startQuoteIdx + 1;
  while (i < source.length) {
    const ch = source[i]!;
    if (ch === "\\") {
      i += 2;
      continue;
    }
    if (ch === quote) {
      return { endIdx: i, innerRaw: source.slice(startQuoteIdx + 1, i) };
    }
    if (ch === "\n" || ch === "\r") {
      break;
    }
    i++;
  }
  return { endIdx: source.length - 1, innerRaw: source.slice(startQuoteIdx + 1) };
}

function scanCssQuotes(
  source: string,
  isScss: boolean,
  anchors: AutoQuoteHints,
  counts: Record<QuoteCategory, CategoryQuoteCounts>
): void {
  let i = 0;
  let atCharsetPending = false;

  while (i < source.length) {
    const ch = source[i]!;
    const next = source[i + 1];

    if (ch === "/" && next === "*") {
      const close = source.indexOf("*/", i + 2);
      i = close === -1 ? source.length : close + 2;
      continue;
    }
    if (isScss && ch === "/" && next === "/") {
      const nl = source.indexOf("\n", i + 2);
      i = nl === -1 ? source.length : nl + 1;
      continue;
    }
    if (ch === "@") {
      const rest = source.slice(i, i + 12).toLowerCase();
      if (rest.startsWith("@charset") && (source[i + 8] === " " || source[i + 8] === "\t")) {
        atCharsetPending = true;
        i += 8;
        continue;
      }
    }
    if (atCharsetPending && (ch === ";" || ch === "\n")) {
      atCharsetPending = false;
      i++;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const { endIdx, innerRaw } = scanQuotedString(source, i);
      if (atCharsetPending) {
        atCharsetPending = false;
      } else {
        recordQuote(anchors, counts, "cssStrings", ch, innerRaw);
      }
      i = endIdx + 1;
      continue;
    }
    i++;
  }
}

function scanHtmlQuotes(
  source: string,
  anchors: AutoQuoteHints,
  counts: Record<QuoteCategory, CategoryQuoteCounts>
): void {
  let i = 0;
  const len = source.length;

  while (i < len) {
    if (source.startsWith("<!--", i)) {
      const close = source.indexOf("-->", i + 4);
      i = close === -1 ? len : close + 3;
      continue;
    }

    if (source[i] === "<") {
      const after = source[i + 1];
      if (after && /[A-Za-z!]/.test(after)) {
        // Scan tag name
        let j = i + 1;
        while (j < len && /[^\s/>]/.test(source[j]!)) {
          j++;
        }
        const tagLower = source.slice(i + 1, j).toLowerCase();

        // Scan attributes inside opening tag
        while (j < len && source[j] !== ">") {
          const ch = source[j]!;
          if (ch === '"' || ch === "'") {
            const { endIdx, innerRaw } = scanQuotedString(source, j);
            if (!innerRaw.includes("&quot;") && !innerRaw.includes("&#39;")) {
              recordQuote(anchors, counts, "htmlAttributes", ch, innerRaw);
            } else {
              const decoded = innerRaw.replaceAll("&quot;", '"').replaceAll("&#39;", "'");
              recordQuote(anchors, counts, "htmlAttributes", ch, decoded);
            }
            j = endIdx + 1;
            continue;
          }
          j++;
        }
        i = j + 1;

        if (tagLower === "script" || tagLower === "style") {
          const closeTag = `</${tagLower}`;
          const closeIdx = source.toLowerCase().indexOf(closeTag, i);
          if (closeIdx !== -1) {
            const gt = source.indexOf(">", closeIdx);
            i = gt === -1 ? len : gt + 1;
          }
        }
        continue;
      }
    }
    i++;
  }
}

const REGEX_PREV_KEYWORDS = new Set([
  "return",
  "case",
  "throw",
  "in",
  "of",
  "typeof",
  "void",
  "delete",
  "yield",
  "await",
  "else",
  "do"
]);

function isRegexLikely(lastWord: string, lastPunct: string): boolean {
  if (lastWord.length > 0 && REGEX_PREV_KEYWORDS.has(lastWord)) {
    return true;
  }
  if (lastPunct.length === 0) {
    return true;
  }
  return "(=,[!&|?:;~+*%^<>/{}".includes(lastPunct);
}

function scanJsQuotes(
  source: string,
  allowJsx: boolean,
  anchors: AutoQuoteHints,
  counts: Record<QuoteCategory, CategoryQuoteCounts>
): void {
  let i = 0;
  const len = source.length;
  let lastWord = "";
  let lastPunct = "";
  let inImportOrExportFrom = false;
  let pendingFromKeyword = false;
  let braceDepth = 0;
  let jsxTagDepth = 0;
  const exprBraceStack: number[] = [];

  const templateBraceDepths: number[] = [];

  while (i < len) {
    const ch = source[i]!;
    const next = source[i + 1];

    // Comments
    if (ch === "/" && next === "/") {
      const nl = source.indexOf("\n", i + 2);
      i = nl === -1 ? len : nl + 1;
      continue;
    }
    if (ch === "/" && next === "*") {
      const close = source.indexOf("*/", i + 2);
      i = close === -1 ? len : close + 2;
      continue;
    }

    // Resume template literal after `${ ... }` closes
    if (ch === "}" && templateBraceDepths.length > 0 && braceDepth === templateBraceDepths[templateBraceDepths.length - 1]) {
      templateBraceDepths.pop();
      i++;
      while (i < len) {
        const tc = source[i]!;
        if (tc === "\\") {
          i += 2;
          continue;
        }
        if (tc === "$" && source[i + 1] === "{") {
          braceDepth++;
          templateBraceDepths.push(braceDepth);
          lastWord = "";
          lastPunct = "{";
          i += 2;
          break;
        }
        if (tc === "`") {
          lastWord = "";
          lastPunct = "`";
          i++;
          break;
        }
        i++;
      }
      continue;
    }

    // Template literal start
    if (ch === "`") {
      i++;
      while (i < len) {
        const tc = source[i]!;
        if (tc === "\\") {
          i += 2;
          continue;
        }
        if (tc === "$" && source[i + 1] === "{") {
          braceDepth++;
          templateBraceDepths.push(braceDepth);
          lastWord = "";
          lastPunct = "{";
          i += 2;
          break;
        }
        if (tc === "`") {
          lastWord = "";
          lastPunct = "`";
          i++;
          break;
        }
        i++;
      }
      continue;
    }

    // Regex literal check
    if (ch === "/" && isRegexLikely(lastWord, lastPunct) && next !== "/" && next !== "*") {
      let j = i + 1;
      let inClass = false;
      while (j < len) {
        const rc = source[j]!;
        if (rc === "\\") {
          j += 2;
          continue;
        }
        if (rc === "[") {
          inClass = true;
        } else if (rc === "]" && inClass) {
          inClass = false;
        } else if (rc === "/" && !inClass) {
          j++;
          while (j < len && /[a-z]/i.test(source[j]!)) j++;
          break;
        } else if (rc === "\n") {
          break;
        }
        j++;
      }
      lastWord = "";
      lastPunct = "/";
      i = j;
      continue;
    }

    // String literals
    if (ch === '"' || ch === "'") {
      const { endIdx, innerRaw } = scanQuotedString(source, i);
      let category: QuoteCategory = "jsStrings";
      if (jsxTagDepth > 0 && exprBraceStack.length === 0) {
        category = "jsxAttributes";
      } else if (inImportOrExportFrom && (pendingFromKeyword || (lastWord === "import" && lastPunct === ""))) {
        category = "jsImports";
      }
      recordQuote(anchors, counts, category, ch, innerRaw);
      inImportOrExportFrom = false;
      pendingFromKeyword = false;
      lastWord = "";
      lastPunct = ch;
      i = endIdx + 1;
      continue;
    }

    // Whitespace
    if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n") {
      if (ch === "\n" && inImportOrExportFrom && braceDepth === 0 && lastPunct !== "from" && lastWord !== "from") {
        // Check if import line already ended without semicolon
        if (lastPunct === "'" || lastPunct === '"') {
          inImportOrExportFrom = false;
        }
      }
      i++;
      continue;
    }

    // Identifiers / keywords
    if (/[A-Za-z_$]/.test(ch)) {
      let j = i + 1;
      while (j < len && /[A-Za-z0-9_$]/.test(source[j]!)) j++;
      const word = source.slice(i, j);
      if ((word === "import" || word === "export") && jsxTagDepth === 0) {
        inImportOrExportFrom = true;
        pendingFromKeyword = false;
      } else if (word === "from" && inImportOrExportFrom && braceDepth === 0) {
        pendingFromKeyword = true;
      }
      lastWord = word;
      lastPunct = "";
      i = j;
      continue;
    }

    // Numbers
    if (/[0-9]/.test(ch)) {
      let j = i + 1;
      while (j < len && /[0-9a-fA-FxXbBoO._n]/.test(source[j]!)) j++;
      lastWord = "";
      lastPunct = "0";
      i = j;
      continue;
    }

    // JSX opening tag heuristic
    if (
      allowJsx &&
      ch === "<" &&
      next !== undefined &&
      (/[A-Za-z_>]/.test(next) || next === "/") &&
      (lastWord.length === 0 || REGEX_PREV_KEYWORDS.has(lastWord) || "(=,[!&|?:;>{}".includes(lastPunct) || lastPunct === "")
    ) {
      if (next !== "/") {
        jsxTagDepth++;
      } else {
        // Closing JSX tag: advance to `>`
        const closeGt = source.indexOf(">", i + 2);
        i = closeGt === -1 ? len : closeGt + 1;
        lastWord = "";
        lastPunct = ">";
        continue;
      }
      lastWord = "";
      lastPunct = "<";
      i++;
      continue;
    }

    if (jsxTagDepth > 0 && ch === ">" && exprBraceStack.length === 0) {
      jsxTagDepth--;
      lastWord = "";
      lastPunct = ">";
      i++;
      continue;
    }

    if (ch === "{") {
      braceDepth++;
      if (jsxTagDepth > 0) {
        exprBraceStack.push(braceDepth);
      }
    } else if (ch === "}") {
      if (exprBraceStack.length > 0 && exprBraceStack[exprBraceStack.length - 1] === braceDepth) {
        exprBraceStack.pop();
      }
      braceDepth = Math.max(0, braceDepth - 1);
    } else if (ch === ";") {
      inImportOrExportFrom = false;
      pendingFromKeyword = false;
    }

    lastWord = "";
    lastPunct = ch;
    i++;
  }
}

/** Scans supported source code quickly (parser-free) to compute per-category quote anchors & counts. */
export function scanSourceQuotes(source: string, languageId: LanguageId): SourceQuoteScanResult {
  const anchors: AutoQuoteHints = {};
  const counts = createEmptyCounts();

  switch (languageId) {
    case "css":
      scanCssQuotes(source, false, anchors, counts);
      break;
    case "scss":
      scanCssQuotes(source, true, anchors, counts);
      break;
    case "html":
      scanHtmlQuotes(source, anchors, counts);
      break;
    case "javascript":
    case "typescript":
      scanJsQuotes(source, false, anchors, counts);
      break;
    case "javascriptreact":
    case "typescriptreact":
      scanJsQuotes(source, true, anchors, counts);
      break;
  }

  return { anchors, counts };
}

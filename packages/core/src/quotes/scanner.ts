import type { AutoQuoteHints, QuoteCategory, QuoteChoice } from "../config/types.js";
import type { LanguageId } from "../plugin/types.js";
import { decodeOuterQuoteEscapes, isNeutralQuoteContent, REGEX_PREV_KEYWORDS } from "./helpers.js";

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
  innerRaw: string,
  decodeBackslash = true
): void {
  const decoded = decodeBackslash
    ? decodeOuterQuoteEscapes(innerRaw, outerQuote)
    : innerRaw.replaceAll("&quot;", '"').replaceAll("&apos;", "'").replaceAll("&#39;", "'");
  if (isNeutralQuoteContent(decoded, outerQuote)) {
    return;
  }
  const choice: QuoteChoice = outerQuote === "'" ? "single" : "double";
  if (anchors[category] === undefined) {
    anchors[category] = choice;
  }
  counts[category][choice]++;
}

function scanQuotedString(
  source: string,
  startQuoteIdx: number,
  allowNewlines = false,
  allowBackslashEscapes = true
): { endIdx: number; innerRaw: string; closed: boolean } {
  const quote = source[startQuoteIdx]!;
  let i = startQuoteIdx + 1;
  while (i < source.length) {
    const ch = source[i]!;
    if (allowBackslashEscapes && ch === "\\") {
      i += 2;
      continue;
    }
    if (ch === quote) {
      return { endIdx: i, innerRaw: source.slice(startQuoteIdx + 1, i), closed: true };
    }
    if (!allowNewlines && (ch === "\n" || ch === "\r")) {
      return { endIdx: i - 1, innerRaw: source.slice(startQuoteIdx + 1, i), closed: false };
    }
    i++;
  }
  return { endIdx: source.length - 1, innerRaw: source.slice(startQuoteIdx + 1), closed: false };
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
    if ((ch === "u" || ch === "U") && source.slice(i, i + 4).toLowerCase() === "url(" &&
      (i === 0 || !/[\w-]/.test(source[i - 1]!))) {
      let argument = i + 4;
      while (argument < source.length && /\s/.test(source[argument]!)) argument++;
      if (source[argument] !== "'" && source[argument] !== '"') {
        i = argument;
        let depth = 1;
        while (i < source.length && depth > 0) {
          const urlChar = source[i];
          if (urlChar === "\\") {
            i += 2;
            continue;
          }
          if (urlChar === "/" && source[i + 1] === "*") {
            const end = source.indexOf("*/", i + 2);
            i = end === -1 ? source.length : end + 2;
            continue;
          }
          if (urlChar === "(") depth++;
          if (urlChar === ")") depth--;
          i++;
        }
        continue;
      }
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
      const { endIdx, innerRaw, closed } = scanQuotedString(source, i, false, true);
      if (atCharsetPending) {
        atCharsetPending = false;
      } else if (closed) {
        recordQuote(anchors, counts, "cssStrings", ch, innerRaw, true);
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
  const lowerSource = source.toLowerCase();

  while (i < len) {
    if (source.startsWith("<!--", i)) {
      const close = source.indexOf("-->", i + 4);
      i = close === -1 ? len : close + 3;
      continue;
    }

    if (source[i] === "<") {
      const after = source[i + 1];
      if (after === "!") {
        if (source.startsWith("<![CDATA[", i)) {
          const close = source.indexOf("]]>", i + 9);
          i = close === -1 ? len : close + 3;
          continue;
        }
        let j = i + 2;
        let quote: string | undefined;
        while (j < len) {
          const ch = source[j]!;
          if (quote) {
            if (ch === quote) quote = undefined;
          } else if (ch === '"' || ch === "'") {
            quote = ch;
          } else if (ch === ">") {
            j++;
            break;
          }
          j++;
        }
        i = j;
        continue;
      }
      if (after && /[A-Za-z]/.test(after)) {
        let j = i + 1;
        while (j < len && /[^\s/>]/.test(source[j]!)) {
          j++;
        }
        const tagLower = lowerSource.slice(i + 1, j);

        while (j < len && source[j] !== ">") {
          const ch = source[j]!;
          if (ch === '"' || ch === "'") {
            const { endIdx, innerRaw, closed } = scanQuotedString(source, j, true, false);
            if (closed) {
              recordQuote(anchors, counts, "htmlAttributes", ch, innerRaw, false);
            }
            j = endIdx + 1;
            continue;
          }
          j++;
        }
        i = j + 1;

        if (tagLower === "script" || tagLower === "style") {
          const closeTag = `</${tagLower}`;
          const closeIdx = lowerSource.indexOf(closeTag, i);
          if (closeIdx !== -1) {
            const gt = source.indexOf(">", closeIdx);
            i = gt === -1 ? len : gt + 1;
          } else {
            i = len;
          }
        }
        continue;
      }
    }
    i++;
  }
}

function isRegexLikely(lastWord: string, lastPunct: string): boolean {
  if (lastWord.length === 0 && lastPunct.length === 0) {
    return true;
  }
  if (lastWord.length > 0 && REGEX_PREV_KEYWORDS.has(lastWord)) {
    return true;
  }
  return lastPunct.length > 0 && "(=,[!&|?:;~+*%^<>/{".includes(lastPunct);
}

function looksLikeTypeScriptGenericParams(source: string, ltIdx: number): boolean {
  let i = ltIdx + 1;
  let depth = 1;
  let quote: string | undefined;
  let braceDepth = 0;

  while (i < source.length && depth > 0 && i - ltIdx < 160) {
    const ch = source[i]!;
    if (quote) {
      if (ch === "\\") {
        i += 2;
        continue;
      }
      if (ch === quote) quote = undefined;
      i++;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      i++;
      continue;
    }
    if (ch === "{") {
      braceDepth++;
      i++;
      continue;
    }
    if (ch === "}") {
      if (braceDepth === 0) return false;
      braceDepth--;
      i++;
      continue;
    }
    if (braceDepth === 0) {
      if (ch === "," || ch === ";") {
        return true;
      }
      if (ch === "<") {
        depth++;
      } else if (ch === ">") {
        depth--;
        if (depth === 0) {
          const inner = source.slice(ltIdx + 1, i);
          return /\bextends\b/.test(inner);
        }
      }
    }
    i++;
  }
  return false;
}

type JsScanScope =
  | { kind: "js"; baseBraceDepth: number; inTemplateAfterBrace?: boolean }
  | { kind: "jsxTag"; typeDepth: number }
  | { kind: "jsxChild" };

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
  let moduleClause: {
    kind: "import" | "export";
    braceBase: number;
    phase: "names" | "source" | "afterSource" | "attributeStart" | "attributes" |
      "equals" | "require" | "requireArgument";
  } | undefined;
  let braceDepth = 0;

  const scopes: JsScanScope[] = [{ kind: "js", baseBraceDepth: 0 }];

  const scanTemplateBody = (): void => {
    while (i < len) {
      const tc = source[i]!;
      if (tc === "\\") {
        i += 2;
        continue;
      }
      if (tc === "$" && source[i + 1] === "{") {
        braceDepth++;
        scopes.push({ kind: "js", baseBraceDepth: braceDepth, inTemplateAfterBrace: true });
        lastWord = "";
        lastPunct = "{";
        i += 2;
        return;
      }
      if (tc === "`") {
        lastWord = "";
        lastPunct = "`";
        i++;
        return;
      }
      i++;
    }
  };

  while (i < len) {
    const top = scopes[scopes.length - 1]!;
    const ch = source[i]!;
    const next = source[i + 1];

    if (top.kind === "jsxChild") {
      if (ch === "<") {
        if (next === "/") {
          const closeGt = source.indexOf(">", i + 2);
          i = closeGt === -1 ? len : closeGt + 1;
          scopes.pop();
          lastWord = "";
          lastPunct = ">";
          continue;
        }
        if (next === ">") {
          scopes.push({ kind: "jsxChild" });
          i += 2;
          continue;
        }
        if (next !== undefined && /[A-Za-z_]/.test(next)) {
          scopes.push({ kind: "jsxTag", typeDepth: 0 });
          i++;
          continue;
        }
      }
      if (ch === "{") {
        braceDepth++;
        scopes.push({ kind: "js", baseBraceDepth: braceDepth });
        lastWord = "";
        lastPunct = "{";
        i++;
        continue;
      }
      i++;
      continue;
    }

    if (top.kind === "jsxTag") {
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
      if (ch === "<") {
        top.typeDepth++;
        i++;
        continue;
      }
      if (top.typeDepth === 0 && ch === "/" && next === ">") {
        scopes.pop();
        i += 2;
        lastWord = "";
        lastPunct = ">";
        continue;
      }
      if (ch === ">") {
        if (top.typeDepth > 0) {
          if (source[i - 1] !== "=") top.typeDepth--;
          i++;
          continue;
        }
        scopes[scopes.length - 1] = { kind: "jsxChild" };
        i++;
        continue;
      }
      if (ch === ";") {
        scopes.pop();
        lastWord = "";
        lastPunct = ";";
        i++;
        continue;
      }
      if (ch === '"' || ch === "'") {
        const isAttribute = top.typeDepth === 0;
        const { endIdx, innerRaw, closed } = scanQuotedString(source, i, isAttribute, !isAttribute);
        if (closed) {
          recordQuote(anchors, counts, isAttribute ? "jsxAttributes" : "jsStrings", ch, innerRaw, !isAttribute);
        }
        i = endIdx + 1;
        continue;
      }
      if (ch === "{") {
        braceDepth++;
        scopes.push({ kind: "js", baseBraceDepth: braceDepth });
        lastWord = "";
        lastPunct = "{";
        i++;
        continue;
      }
      i++;
      continue;
    }

    // Standard JS/TS mode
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

    if (ch === "`") {
      i++;
      scanTemplateBody();
      continue;
    }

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

    if (ch === '"' || ch === "'") {
      const { endIdx, innerRaw, closed } = scanQuotedString(source, i, false, true);
      const phase = moduleClause?.phase;
      const sideEffectImport = phase === "names" && moduleClause?.kind === "import" && lastWord === "import";
      const inSpecifiers = phase === "names" && moduleClause !== undefined &&
        (braceDepth > moduleClause.braceBase || (moduleClause.kind === "export" && lastWord === "as"));
      if (closed) {
        const isImport = inSpecifiers || sideEffectImport || phase === "source" ||
          phase === "attributes" || phase === "requireArgument";
        recordQuote(anchors, counts, isImport ? "jsImports" : "jsStrings", ch, innerRaw, true);
      }
      if (moduleClause && (phase === "source" || sideEffectImport)) {
        moduleClause.phase = "afterSource";
      } else if (!inSpecifiers && phase !== "attributes") {
        moduleClause = undefined;
      }
      lastWord = "";
      lastPunct = ch;
      i = endIdx + 1;
      continue;
    }

    if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n") {
      i++;
      continue;
    }

    if (/[A-Za-z_$]/.test(ch)) {
      let j = i + 1;
      while (j < len && /[A-Za-z0-9_$]/.test(source[j]!)) j++;
      const word = source.slice(i, j);
      if ((word === "import" || word === "export") && lastPunct !== ".") {
        if (!moduleClause || braceDepth === moduleClause.braceBase) {
          moduleClause = { kind: word, braceBase: braceDepth, phase: "names" };
        }
      } else if (moduleClause?.phase === "afterSource") {
        if (word === "with" || word === "assert") {
          moduleClause.phase = "attributeStart";
        } else {
          moduleClause = undefined;
        }
      } else if (moduleClause?.phase === "equals") {
        if (word === "require") moduleClause.phase = "require";
        else moduleClause = undefined;
      } else if (word === "from" && moduleClause?.phase === "names" && braceDepth === moduleClause.braceBase) {
        moduleClause.phase = "source";
      } else if (
        moduleClause?.phase === "names" &&
        braceDepth === moduleClause.braceBase &&
        (word === "const" ||
          word === "let" ||
          word === "var" ||
          word === "function" ||
          word === "class" ||
          word === "default" ||
          word === "async" ||
          word === "interface" ||
          word === "enum" ||
          (moduleClause.kind === "export" &&
            (lastWord === "export" || lastWord === "declare") &&
            (word === "namespace" || word === "module")))
      ) {
        moduleClause = undefined;
      }
      lastWord = word;
      lastPunct = "";
      i = j;
      continue;
    }

    if (/[0-9]/.test(ch)) {
      let j = i + 1;
      while (j < len && /[0-9a-fA-FxXbBoO._n]/.test(source[j]!)) j++;
      lastWord = "";
      lastPunct = "0";
      i = j;
      continue;
    }

    if (
      allowJsx &&
      ch === "<" &&
      next !== undefined &&
      (next === ">" || /[A-Za-z_]/.test(next)) &&
      ((lastWord.length === 0 && lastPunct.length === 0) ||
        REGEX_PREV_KEYWORDS.has(lastWord) ||
        "(=,[!&|?:;>{}".includes(lastPunct)) &&
      !looksLikeTypeScriptGenericParams(source, i)
    ) {
      if (next === ">") {
        scopes.push({ kind: "jsxChild" });
        lastWord = "";
        lastPunct = ">";
        i += 2;
        continue;
      }
      scopes.push({ kind: "jsxTag", typeDepth: 0 });
      lastWord = "";
      lastPunct = "<";
      i++;
      continue;
    }

    if (ch === "{") {
      if (moduleClause?.phase === "attributeStart") moduleClause.phase = "attributes";
      braceDepth++;
      lastWord = "";
      lastPunct = "{";
      i++;
      continue;
    }

    if (ch === "}") {
      if (scopes.length > 1 && braceDepth === top.baseBraceDepth) {
        braceDepth = Math.max(0, braceDepth - 1);
        const popped = scopes.pop() as Extract<JsScanScope, { kind: "js" }>;
        lastWord = "";
        lastPunct = "}";
        i++;
        if (popped.inTemplateAfterBrace) {
          scanTemplateBody();
        }
        continue;
      }
      braceDepth = Math.max(0, braceDepth - 1);
      if (moduleClause?.phase === "attributes" && braceDepth === moduleClause.braceBase) {
        moduleClause = undefined;
      }
      lastWord = "";
      lastPunct = "}";
      i++;
      continue;
    }

    if (ch === "=" && moduleClause?.kind === "import" && braceDepth === moduleClause.braceBase &&
      (moduleClause.phase === "names" || moduleClause.phase === "source")) {
      moduleClause.phase = "equals";
    } else if (ch === "(" && moduleClause?.phase === "require") {
      moduleClause.phase = "requireArgument";
    } else if (ch === ";" || ch === "(" || ch === "." || moduleClause?.phase === "afterSource" ||
      (ch === "=" && moduleClause?.kind === "export")) {
      moduleClause = undefined;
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

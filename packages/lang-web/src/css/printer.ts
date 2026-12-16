import type { AtRule, ChildNode, Comment, Container, Declaration, Root, Rule } from "postcss";
import {
  concat,
  group,
  hardline,
  indent,
  join,
  line,
  rewriteStringLiteralWithSmartQuotes,
  scanSourceQuotes,
  verbatim,
  type Doc,
  type FormatContext,
  type QuoteMode
} from "@the-zone-beautiful/core";
import {
  countCommentsInCssNode,
  isCssIgnoreComment,
  isCssIgnoreEnd,
  isCssIgnoreStart
} from "./ignore.js";
import { countRawCssComments, getRawCssString, type CssParsedAst } from "./parser.js";
import { tokenizeCssValue, type CssValueToken } from "./tokenizer.js";

function countBlankLines(before: string | undefined): number {
  if (!before) {
    return 0;
  }
  let newlines = 0;
  for (let i = 0; i < before.length; i++) {
    if (before[i] === "\n") {
      newlines++;
    }
  }
  return Math.max(0, newlines - 1);
}

function normalizeCssString(
  rawString: string,
  quotePref: Exclude<QuoteMode, "auto">
): string {
  return rewriteStringLiteralWithSmartQuotes(rawString, quotePref);
}

function normalizeInlineComment(raw: string, isScss: boolean): string {
  if (isScss && raw.startsWith("//")) {
    return raw.replace(/\r$/, "");
  }
  return raw;
}

function formatTokenAtom(
  token: CssValueToken,
  quotePref: "single" | "double" | "preserve",
  isScss: boolean,
  forceDoubleQuote = false
): string {
  if (token.type === "string") {
    return normalizeCssString(token.raw, forceDoubleQuote ? "double" : quotePref);
  }
  if (token.type === "comment") {
    return normalizeInlineComment(token.raw, isScss);
  }
  return token.raw;
}

function formatTokenList(
  tokens: CssValueToken[],
  options: {
    isScss: boolean;
    quotePref: "single" | "double" | "preserve";
    preserveNewlines: boolean;
    forceDoubleQuote?: boolean;
  }
): { doc: Doc; hasLeadingNewline: boolean; hasTopLevelNewline: boolean } {
  if (tokens.length === 0) {
    return { doc: "", hasLeadingNewline: false, hasTopLevelNewline: false };
  }

  const parts: Doc[] = [];
  let parenDepth = 0;
  let hasTopLevelNewline = false;
  const isScssLineComment = (tok: CssValueToken | undefined): boolean =>
    options.isScss && tok?.type === "comment" && tok.raw.startsWith("//");

  const pushAtDepth = (target: Doc[][], item: Doc, depth: number): void => {
    target[depth]?.push(item);
  };

  if (!options.preserveNewlines) {
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i]!;
      const prev = tokens[i - 1];
      const atom = formatTokenAtom(tok, options.quotePref, options.isScss, options.forceDoubleQuote);

      if (i > 0) {
        if (isScssLineComment(prev)) {
          parts.push(hardline);
          hasTopLevelNewline = true;
        } else if (needsSpaceBetweenTokens(prev, tok)) {
          parts.push(" ");
        }
      }
      parts.push(atom);
    }
    if (isScssLineComment(tokens[tokens.length - 1])) {
      parts.push(hardline);
      hasTopLevelNewline = true;
    }
    return { doc: concat(parts), hasLeadingNewline: false, hasTopLevelNewline };
  }

  // Build hierarchical Doc structure so multi-line paren/function blocks
  // (`$map: (\n a: 1\n)`, `linear-gradient(\n a,\n b\n)`) and continuation lines indent cleanly.
  const stack: Doc[][] = [[]];
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i]!;
    const prev = tokens[i - 1];

    if (tok.type === "paren" && tok.raw === ")") {
      const breakBeforeClose = tok.hasNewlineBefore || isScssLineComment(prev);
      if (parenDepth === 0) {
        if (breakBeforeClose && i > 0) {
          hasTopLevelNewline = true;
          pushAtDepth(stack, hardline, 0);
        } else if (i > 0 && needsSpaceBetweenTokens(prev, tok)) {
          pushAtDepth(stack, " ", 0);
        }
        pushAtDepth(stack, ")", 0);
        continue;
      }

      const body = stack.pop() ?? [];
      parenDepth--;

      const hasMultilineInside = body.some((item) => item === hardline);
      if (hasMultilineInside) {
        pushAtDepth(stack, indent(concat(body)), parenDepth);
        if (breakBeforeClose) {
          pushAtDepth(stack, hardline, parenDepth);
        }
        pushAtDepth(stack, ")", parenDepth);
      } else {
        pushAtDepth(stack, concat(body), parenDepth);
        if (breakBeforeClose) {
          pushAtDepth(stack, hardline, parenDepth);
        }
        pushAtDepth(stack, ")", parenDepth);
      }
      continue;
    }

    if ((tok.type === "paren" && tok.raw === "(") || tok.type === "function-open") {
      if (i > 0) {
        if (tok.hasNewlineBefore) {
          if (parenDepth === 0) {
            hasTopLevelNewline = true;
          }
          pushAtDepth(stack, hardline, parenDepth);
        } else if (needsSpaceBetweenTokens(prev, tok)) {
          pushAtDepth(stack, " ", parenDepth);
        }
      }
      pushAtDepth(stack, tok.raw, parenDepth);
      parenDepth++;
      stack.push([]);
      continue;
    }

    const atom = formatTokenAtom(tok, options.quotePref, options.isScss, options.forceDoubleQuote);
    const inParenBodyFirst =
      (stack[parenDepth]?.length ?? 0) === 0 && parenDepth > 0;
    if ((tok.hasNewlineBefore && (i > 0 || parenDepth > 0)) || (i > 0 && isScssLineComment(prev))) {
      if (parenDepth === 0 && i > 0) {
        hasTopLevelNewline = true;
      }
      pushAtDepth(stack, hardline, parenDepth);
    } else if (i > 0 && !inParenBodyFirst && needsSpaceBetweenTokens(prev, tok)) {
      pushAtDepth(stack, " ", parenDepth);
    }
    pushAtDepth(stack, atom, parenDepth);
  }

  while (stack.length > 1) {
    const rem = stack.pop()!;
    stack[stack.length - 1]?.push(concat(rem));
  }

  if (isScssLineComment(tokens[tokens.length - 1])) {
    pushAtDepth(stack, hardline, 0);
    hasTopLevelNewline = true;
  }

  return {
    doc: concat(stack[0] ?? []),
    hasLeadingNewline: tokens[0]?.hasNewlineBefore ?? false,
    hasTopLevelNewline
  };
}

function needsSpaceBetweenTokens(prev: CssValueToken | undefined, curr: CssValueToken): boolean {
  if (!prev) {
    return false;
  }
  if (curr.type === "comma") {
    return false;
  }
  if ((prev.type === "paren" && prev.raw === "(") || prev.type === "function-open") {
    return false;
  }
  if (curr.type === "paren" && curr.raw === ")") {
    return false;
  }
  return true;
}

function splitSelectorList(rawSelector: string): string[] {
  const parts: string[] = [];
  let start = 0;
  let i = 0;
  let parenDepth = 0;
  let bracketDepth = 0;
  let quote: string | null = null;

  while (i < rawSelector.length) {
    const ch = rawSelector[i];
    const next = rawSelector[i + 1];

    if (quote) {
      if (ch === "\\") {
        i += 2;
        continue;
      }
      if (ch === quote) {
        quote = null;
      }
      i++;
      continue;
    }

    if (ch === "'" || ch === '"') {
      quote = ch;
      i++;
      continue;
    }

    if (ch === "/" && next === "*") {
      i += 2;
      while (i < rawSelector.length && !(rawSelector[i] === "*" && rawSelector[i + 1] === "/")) {
        i++;
      }
      i += 2;
      continue;
    }

    if (ch === "(") {
      parenDepth++;
    } else if (ch === ")" && parenDepth > 0) {
      parenDepth--;
    } else if (ch === "[") {
      bracketDepth++;
    } else if (ch === "]" && bracketDepth > 0) {
      bracketDepth--;
    } else if (ch === "," && parenDepth === 0 && bracketDepth === 0) {
      parts.push(rawSelector.slice(start, i).trim());
      start = i + 1;
    }

    i++;
  }

  const tail = rawSelector.slice(start).trim();
  if (tail.length > 0 || parts.length === 0) {
    parts.push(tail);
  }
  return parts;
}

function normalizeSelectorItem(item: string): string {
  // Collapse internal newlines/multiple spaces outside comments/quotes into single spaces.
  let out = "";
  let i = 0;
  let quote: string | null = null;
  let pendingSpace = false;

  while (i < item.length) {
    const ch = item[i];
    const next = item[i + 1];

    if (quote) {
      out += ch;
      if (ch === "\\" && next !== undefined) {
        out += next;
        i += 2;
        continue;
      }
      if (ch === quote) {
        quote = null;
      }
      i++;
      continue;
    }

    if (ch === "'" || ch === '"') {
      if (pendingSpace && out.length > 0) {
        out += " ";
      }
      pendingSpace = false;
      quote = ch;
      out += ch;
      i++;
      continue;
    }

    if (ch === "/" && next === "*") {
      if (pendingSpace && out.length > 0) {
        out += " ";
      }
      pendingSpace = false;
      const start = i;
      i += 2;
      while (i < item.length && !(item[i] === "*" && item[i + 1] === "/")) {
        i++;
      }
      i = Math.min(item.length, i + 2);
      out += item.slice(start, i);
      continue;
    }

    if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n") {
      pendingSpace = true;
      i++;
      continue;
    }

    if (pendingSpace && out.length > 0) {
      out += " ";
    }
    pendingSpace = false;
    out += ch;
    i++;
  }

  return out.trim();
}

export function printCssToDoc(
  parsed: CssParsedAst,
  ctx: FormatContext
): { doc: Doc; printedCommentCount: number } {
  let printedCommentCount = 0;
  const isScss = parsed.isScss;
  const { config, source } = ctx;
  const resolvedCssQuote: Exclude<QuoteMode, "auto"> =
    config.quotes === "auto"
      ? (ctx.autoQuoteHints?.cssStrings ??
        scanSourceQuotes(source, isScss ? "scss" : "css").anchors.cssStrings ??
        "double")
      : config.quotes;

  function printComment(node: Comment): Doc {
    printedCommentCount++;
    if (isScss && node.raws.inline) {
      const text = typeof node.raws.text === "string" ? node.raws.text : node.text;
      const trimmedRight = text.replace(/[ \t]+$/, "");
      return trimmedRight.length > 0 ? `// ${trimmedRight.trimStart()}` : "//";
    }
    return `/*${node.raws.left ?? " "}${node.text.trim()}${node.raws.right ?? " "}*/`;
  }

  function printRule(node: Rule): Doc {
    const rawSelector = node.raws.selector?.raw ?? node.selector;
    printedCommentCount += countRawCssComments(node.raws.selector?.raw, isScss);
    printedCommentCount += countRawCssComments(node.raws.between, isScss);

    const selectorParts = splitSelectorList(rawSelector).map(normalizeSelectorItem);
    const hasSourceBreak = rawSelector.includes("\n");
    const mode = config.lineBreaks.cssRules;

    let selectorDoc: Doc;
    if (selectorParts.length <= 1) {
      selectorDoc = selectorParts[0] ?? "";
    } else if (mode === "expand") {
      selectorDoc = join(concat([",", hardline]), selectorParts);
    } else if (mode === "preserve" && hasSourceBreak) {
      selectorDoc = join(concat([",", hardline]), selectorParts);
    } else {
      selectorDoc = group(join(concat([",", line]), selectorParts));
    }

    const bodyDoc = printContainerChildren(node);
    const openBrace: Doc = config.placeOpenBraceOnNewLine
      ? concat([hardline, "{"])
      : " {";

    if (!node.nodes || node.nodes.length === 0) {
      return concat([selectorDoc, openBrace, "}"]);
    }

    return concat([selectorDoc, openBrace, indent(concat([hardline, bodyDoc])), hardline, "}"]);
  }

  function printDeclaration(node: Declaration): Doc {
    const rawValue = getRawCssString(node.raws.value, isScss) ?? node.value;
    printedCommentCount += countRawCssComments(getRawCssString(node.raws.value, isScss), isScss);
    printedCommentCount += countRawCssComments(node.raws.between, isScss);

    const betweenHasNewline = node.raws.between?.includes("\n") ?? false;
    const rawValueHasNewline = rawValue.includes("\n");
    const preserveNewlines =
      config.lineBreaks.cssRules === "preserve" && (betweenHasNewline || rawValueHasNewline);

    const tokens = tokenizeCssValue(rawValue, isScss);
    const formatted = formatTokenList(tokens, {
      isScss,
      quotePref: resolvedCssQuote,
      preserveNewlines
    });

    let importantSuffix = "";
    if (node.important) {
      if (typeof node.raws.important === "string") {
        printedCommentCount += countRawCssComments(node.raws.important, isScss);
        importantSuffix = ` ${node.raws.important.trim()}`;
      } else {
        importantSuffix = " !important";
      }
    }

    if ((preserveNewlines && betweenHasNewline) || formatted.hasTopLevelNewline) {
      return concat([
        node.prop,
        ":",
        indent(concat([preserveNewlines && betweenHasNewline ? hardline : " ", formatted.doc])),
        importantSuffix,
        ";"
      ]);
    }

    return concat([node.prop, ": ", formatted.doc, importantSuffix, ";"]);
  }

  function printAtRule(node: AtRule): Doc {
    const rawParams = getRawCssString(node.raws.params, isScss) ?? node.params;
    printedCommentCount += countRawCssComments(getRawCssString(node.raws.params, isScss), isScss);
    printedCommentCount += countRawCssComments(node.raws.between, isScss);
    printedCommentCount += countRawCssComments(node.raws.afterName, isScss);

    const lowerName = node.name.toLowerCase();
    const isCharset = lowerName === "charset";
    const afterNameComments = countRawCssComments(node.raws.afterName, isScss);
    const hasAfterNameComment = afterNameComments > 0 && node.raws.afterName;

    let paramsDoc: Doc = "";
    if (rawParams.trim().length > 0) {
      const tokens = tokenizeCssValue(rawParams, isScss);
      const formatted = formatTokenList(tokens, {
        isScss,
        quotePref: resolvedCssQuote,
        preserveNewlines: config.lineBreaks.cssRules === "preserve" && rawParams.includes("\n"),
        forceDoubleQuote: isCharset
      });
      const prefix = hasAfterNameComment ? ` ${node.raws.afterName!.trim()} ` : " ";
      paramsDoc = concat([prefix, formatted.doc]);
    } else if (hasAfterNameComment) {
      paramsDoc = ` ${node.raws.afterName!.trim()}`;
    }

    if (!node.nodes) {
      return concat(["@", node.name, paramsDoc, ";"]);
    }

    const openBrace: Doc = config.placeOpenBraceOnNewLine
      ? concat([hardline, "{"])
      : " {";

    if (node.nodes.length === 0) {
      return concat(["@", node.name, paramsDoc, openBrace, "}"]);
    }

    const bodyDoc = printContainerChildren(node);
    return concat([
      "@",
      node.name,
      paramsDoc,
      openBrace,
      indent(concat([hardline, bodyDoc])),
      hardline,
      "}"
    ]);
  }

  function sliceRawRange(startOffset: number, endOffset: number): Doc {
    const raw = source.slice(startOffset, endOffset);
    const lines = raw.split(/\r?\n/);
    if (lines.length === 1) {
      return verbatim(raw);
    }
    const docs: Doc[] = [];
    for (let idx = 0; idx < lines.length; idx++) {
      if (idx > 0) {
        docs.push(hardline);
      }
      docs.push(verbatim(lines[idx] ?? ""));
    }
    return concat(docs);
  }

  function isElseAfterIf(prev: ChildNode | null, curr: ChildNode): boolean {
    if (!prev || prev.type !== "atrule" || curr.type !== "atrule") {
      return false;
    }
    const prevName = prev.name.toLowerCase();
    const currName = curr.name.toLowerCase();
    return (prevName === "if" || prevName === "else") && currName === "else";
  }

  function printContainerChildren(container: Container): Doc {
    const nodes = container.nodes ?? [];
    if (nodes.length === 0) {
      return "";
    }

    const out: Doc[] = [];
    let prevPrinted: ChildNode | null = null;
    let skipNext = false;
    let i = 0;

    while (i < nodes.length) {
      const node = nodes[i]!;

      if (prevPrinted) {
        if (isElseAfterIf(prevPrinted, node) && !config.placeOpenBraceOnNewLine) {
          out.push(" ");
        } else {
          out.push(hardline);
          const blanks = Math.min(countBlankLines(node.raws.before), config.maxBlankLines);
          for (let b = 0; b < blanks; b++) {
            out.push(hardline);
          }
        }
      }

      // Range ignore: /* tzone-ignore-start */ ... /* tzone-ignore-end */
      if (node.type === "comment" && isCssIgnoreStart(node.text)) {
        const startOffset = node.source?.start?.offset;
        let endIdx = -1;
        for (let j = i + 1; j < nodes.length; j++) {
          const candidate = nodes[j]!;
          if (candidate.type === "comment" && isCssIgnoreEnd(candidate.text)) {
            endIdx = j;
            break;
          }
        }

        if (endIdx !== -1 && startOffset !== undefined) {
          const endNode = nodes[endIdx]!;
          const endOffset = endNode.source?.end?.offset;
          if (endOffset !== undefined) {
            for (let j = i; j <= endIdx; j++) {
              printedCommentCount += countCommentsInCssNode(nodes[j]!, isScss);
            }
            out.push(sliceRawRange(startOffset, endOffset));
            prevPrinted = endNode;
            i = endIdx + 1;
            continue;
          }
        }
      }

      if (skipNext) {
        skipNext = false;
        const startOffset = node.source?.start?.offset;
        const endOffset = node.source?.end?.offset;
        if (startOffset !== undefined && endOffset !== undefined) {
          printedCommentCount += countCommentsInCssNode(node, isScss);
          out.push(sliceRawRange(startOffset, endOffset));
          prevPrinted = node;
          i++;
          continue;
        }
      }

      if (node.type === "comment") {
        if (isCssIgnoreComment(node.text)) {
          skipNext = true;
        }
        out.push(printComment(node));
        prevPrinted = node;
        i++;
        continue;
      }

      if (node.type === "rule") {
        out.push(printRule(node));
        prevPrinted = node;
        i++;
        continue;
      }

      if (node.type === "decl") {
        out.push(printDeclaration(node));
        prevPrinted = node;
        i++;
        continue;
      }

      if (node.type === "atrule") {
        out.push(printAtRule(node));
        prevPrinted = node;
        i++;
        continue;
      }

      i++;
    }

    return concat(out);
  }

  function printRoot(root: Root): Doc {
    const nodes = root.nodes ?? [];
    if (nodes.length === 0) {
      return config.insertFinalNewline ? hardline : "";
    }

    const parts: Doc[] = [];
    if (config.preserveEdgeBlankLines && nodes[0]?.raws.before) {
      const leadingBlanks = Math.min(
        countBlankLines(nodes[0].raws.before) + (nodes[0].raws.before.startsWith("\n") ? 1 : 0),
        config.maxBlankLines
      );
      for (let b = 0; b < leadingBlanks; b++) {
        parts.push(verbatim("\n"));
      }
    }

    parts.push(printContainerChildren(root));

    if (config.preserveEdgeBlankLines && root.raws.after) {
      const trailingBlanks = Math.min(countBlankLines(root.raws.after), config.maxBlankLines);
      for (let b = 0; b < trailingBlanks; b++) {
        parts.push(verbatim("\n"));
      }
    }

    if (config.insertFinalNewline) {
      parts.push(hardline);
    }

    return concat(parts);
  }

  return {
    doc: printRoot(parsed.root),
    printedCommentCount
  };
}

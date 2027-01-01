import type { AtRule, ChildNode, Comment, Container, Declaration, Root, Rule } from "postcss";
import {
  concat,
  group,
  hardline,
  indent,
  join,
  line,
  literalline,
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
  if (prev.type === "paren" && prev.raw === ")" && curr.raw === "...") {
    return false;
  }
  if (prev.type === "string" && curr.raw === ":") {
    return false;
  }
  return true;
}

interface RawCommentToken {
  readonly text: string;
  readonly isLine: boolean;
}

function extractRawComments(raw: string | undefined, isScss: boolean): RawCommentToken[] {
  if (!raw) {
    return [];
  }
  const out: RawCommentToken[] = [];
  let i = 0;
  while (i < raw.length) {
    const ch = raw[i];
    const next = raw[i + 1];
    if (ch === "/" && next === "*") {
      const start = i;
      i += 2;
      while (i < raw.length && !(raw[i] === "*" && raw[i + 1] === "/")) {
        i++;
      }
      i = Math.min(raw.length, i + 2);
      out.push({ text: raw.slice(start, i), isLine: false });
      continue;
    }
    if (isScss && ch === "/" && next === "/") {
      const start = i;
      i += 2;
      while (i < raw.length && raw[i] !== "\n") {
        i++;
      }
      out.push({ text: raw.slice(start, i).replace(/\r$/, ""), isLine: true });
      continue;
    }
    i++;
  }
  return out;
}

function splitBetweenCommentsForDecl(
  rawBetween: string | undefined,
  isScss: boolean
): { beforeColon: RawCommentToken[]; afterColon: RawCommentToken[] } {
  if (!rawBetween) {
    return { beforeColon: [], afterColon: [] };
  }
  const beforeColon: RawCommentToken[] = [];
  const afterColon: RawCommentToken[] = [];
  let seenColon = false;
  let i = 0;
  while (i < rawBetween.length) {
    const ch = rawBetween[i];
    const next = rawBetween[i + 1];
    if (ch === "/" && next === "*") {
      const start = i;
      i += 2;
      while (i < rawBetween.length && !(rawBetween[i] === "*" && rawBetween[i + 1] === "/")) {
        i++;
      }
      i = Math.min(rawBetween.length, i + 2);
      (seenColon ? afterColon : beforeColon).push({ text: rawBetween.slice(start, i), isLine: false });
      continue;
    }
    if (isScss && ch === "/" && next === "/") {
      const start = i;
      i += 2;
      while (i < rawBetween.length && rawBetween[i] !== "\n") {
        i++;
      }
      (seenColon ? afterColon : beforeColon).push({
        text: rawBetween.slice(start, i).replace(/\r$/, ""),
        isLine: true
      });
      continue;
    }
    if (ch === ":") {
      seenColon = true;
    }
    i++;
  }
  return { beforeColon, afterColon };
}

function splitImportantAndTrailingLineComment(
  rawImportant: string,
  isScss: boolean
): { importantText: string; trailingLineComment?: string } {
  if (!isScss) {
    return { importantText: rawImportant.trim() };
  }
  let i = 0;
  while (i < rawImportant.length) {
    const ch = rawImportant[i];
    const next = rawImportant[i + 1];
    if (ch === "/" && next === "*") {
      i += 2;
      while (i < rawImportant.length && !(rawImportant[i] === "*" && rawImportant[i + 1] === "/")) {
        i++;
      }
      i += 2;
      continue;
    }
    if (ch === "/" && next === "/") {
      return {
        importantText: rawImportant.slice(0, i).trim(),
        trailingLineComment: rawImportant.slice(i).replace(/\r$/, "").trimEnd()
      };
    }
    i++;
  }
  return { importantText: rawImportant.trim() };
}

function splitSelectorList(rawSelector: string, isScss: boolean): string[] {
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

    if (isScss && ch === "/" && next === "/") {
      i += 2;
      while (i < rawSelector.length && rawSelector[i] !== "\n") {
        i++;
      }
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

function normalizeSelectorItem(
  item: string,
  isScss: boolean,
  quotePref: Exclude<QuoteMode, "auto">
): Doc {
  // Collapse internal newlines/multiple spaces outside comments/quotes into single spaces,
  // preserving SCSS // line comments with hardline and normalizing quoted attribute strings.
  const segments: Doc[] = [];
  let out = "";
  let i = 0;
  let pendingSpace = false;

  const flushOut = (): void => {
    if (out.length > 0) {
      segments.push(out);
      out = "";
    }
  };

  while (i < item.length) {
    const ch = item[i];
    const next = item[i + 1];

    if (ch === "'" || ch === '"') {
      if (pendingSpace && (out.length > 0 || segments.length > 0)) {
        out += " ";
      }
      pendingSpace = false;
      const start = i;
      const quote = ch;
      i++;
      while (i < item.length) {
        if (item[i] === "\\") {
          i += 2;
          continue;
        }
        if (item[i] === quote) {
          i++;
          break;
        }
        i++;
      }
      out += normalizeCssString(item.slice(start, i), quotePref);
      continue;
    }

    if (ch === "/" && next === "*") {
      if (pendingSpace && (out.length > 0 || segments.length > 0)) {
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

    if (isScss && ch === "/" && next === "/") {
      if (pendingSpace && (out.length > 0 || segments.length > 0)) {
        out += " ";
      }
      pendingSpace = false;
      const start = i;
      i += 2;
      while (i < item.length && item[i] !== "\n") {
        i++;
      }
      out += item.slice(start, i).replace(/\r$/, "");
      flushOut();
      segments.push(hardline);
      if (i < item.length) {
        i++;
      }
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

  out = out.trimEnd();
  flushOut();
  if (segments.length === 0) {
    return "";
  }
  if (segments.length === 1 && typeof segments[0] === "string") {
    return segments[0].trim();
  }
  return concat(segments);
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
      if (trimmedRight.startsWith("/")) {
        return `//${trimmedRight}`;
      }
      return trimmedRight.length > 0 ? `// ${trimmedRight.trimStart()}` : "//";
    }
    const rendered = `/*${node.raws.left ?? " "}${node.text.trim()}${node.raws.right ?? " "}*/`;
    return rendered.includes("\n") ? verbatim(rendered) : rendered;
  }

  function printBetweenCommentsDoc(comments: readonly RawCommentToken[]): { doc: Doc[]; endsWithLine: boolean } {
    if (comments.length === 0) {
      return { doc: [], endsWithLine: false };
    }
    const out: Doc[] = [];
    for (let idx = 0; idx < comments.length; idx++) {
      const c = comments[idx]!;
      out.push(idx === 0 || !comments[idx - 1]!.isLine ? " " : hardline, c.isLine ? c.text : c.text);
    }
    return { doc: out, endsWithLine: comments[comments.length - 1]!.isLine };
  }

  function printRule(node: Rule): Doc {
    const rawSelector = getRawCssString(node.raws.selector, isScss) ?? node.selector;
    printedCommentCount += countRawCssComments(rawSelector, isScss);
    printedCommentCount += countRawCssComments(node.raws.between, isScss);

    const selectorParts = splitSelectorList(rawSelector, isScss).map((part) =>
      normalizeSelectorItem(part, isScss, resolvedCssQuote)
    );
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

    const between = printBetweenCommentsDoc(extractRawComments(node.raws.between, isScss));
    const bodyDoc = printContainerChildren(node);
    const openBrace: Doc =
      config.placeOpenBraceOnNewLine || between.endsWithLine
        ? concat([...between.doc, hardline, "{"])
        : concat([...between.doc, " {"]);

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

    const betweenParts = splitBetweenCommentsForDecl(node.raws.between, isScss);
    const beforeColonInfo = printBetweenCommentsDoc(betweenParts.beforeColon);
    const afterColonInfo = printBetweenCommentsDoc(betweenParts.afterColon);

    let importantSuffix = "";
    let trailingLineComment: string | undefined;
    if (node.important) {
      if (typeof node.raws.important === "string") {
        printedCommentCount += countRawCssComments(node.raws.important, isScss);
        const splitImp = splitImportantAndTrailingLineComment(node.raws.important, isScss);
        importantSuffix = ` ${splitImp.importantText}`;
        trailingLineComment = splitImp.trailingLineComment;
      } else {
        importantSuffix = " !important";
      }
    }

    const propAndColon: Doc[] = [
      node.prop,
      ...beforeColonInfo.doc,
      ...(beforeColonInfo.endsWithLine ? [hardline] : []),
      ":"
    ];
    const afterColonPrefix: Doc[] =
      afterColonInfo.doc.length > 0
        ? [...afterColonInfo.doc, ...(afterColonInfo.endsWithLine ? [hardline] : [" "])]
        : [];
    const trailingAfterSemi: Doc[] =
      trailingLineComment !== undefined ? [hardline, trailingLineComment] : [];

    if ((preserveNewlines && betweenHasNewline && afterColonInfo.doc.length === 0) || formatted.hasTopLevelNewline) {
      return concat([
        ...propAndColon,
        indent(
          concat([
            ...(afterColonInfo.doc.length > 0
              ? afterColonPrefix
              : [preserveNewlines && betweenHasNewline ? hardline : " "]),
            formatted.doc
          ])
        ),
        importantSuffix,
        ";",
        ...trailingAfterSemi
      ]);
    }

    return concat([
      ...propAndColon,
      ...(afterColonPrefix.length > 0 ? afterColonPrefix : [" "]),
      formatted.doc,
      importantSuffix,
      ";",
      ...trailingAfterSemi
    ]);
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
    const afterNameHasLineComment =
      isScss && Boolean(hasAfterNameComment && node.raws.afterName!.includes("//"));

    let paramsDoc: Doc = "";
    if (rawParams.trim().length > 0) {
      const tokens = tokenizeCssValue(rawParams, isScss);
      const formatted = formatTokenList(tokens, {
        isScss,
        quotePref: resolvedCssQuote,
        preserveNewlines: config.lineBreaks.cssRules === "preserve" && rawParams.includes("\n"),
        forceDoubleQuote: isCharset
      });
      if (afterNameHasLineComment) {
        paramsDoc = concat([" ", node.raws.afterName!.trim(), hardline, formatted.doc]);
      } else {
        const prefix = hasAfterNameComment ? ` ${node.raws.afterName!.trim()} ` : " ";
        paramsDoc = concat([prefix, formatted.doc]);
      }
    } else if (hasAfterNameComment) {
      paramsDoc = afterNameHasLineComment
        ? concat([" ", node.raws.afterName!.trim(), hardline])
        : ` ${node.raws.afterName!.trim()}`;
    }

    const between = printBetweenCommentsDoc(extractRawComments(node.raws.between, isScss));

    if (!node.nodes) {
      return concat([
        "@",
        node.name,
        paramsDoc,
        ...between.doc,
        ...(between.endsWithLine ? [hardline] : []),
        ";"
      ]);
    }

    const openBrace: Doc =
      config.placeOpenBraceOnNewLine || between.endsWithLine
        ? concat([...between.doc, hardline, "{"])
        : concat([...between.doc, " {"]);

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
        docs.push(literalline);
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
        countBlankLines(nodes[0].raws.before) + (/^\r?\n/.test(nodes[0].raws.before) ? 1 : 0),
        config.maxBlankLines
      );
      for (let b = 0; b < leadingBlanks; b++) {
        parts.push(verbatim("\n"));
      }
    }

    parts.push(printContainerChildren(root));

    // A file without a final newline cannot hold a blank last line: the next format would not see it.
    // Inside <style> the closing tag follows, so there it can.
    if (config.preserveEdgeBlankLines && root.raws.after && (config.insertFinalNewline || ctx.embedded)) {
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

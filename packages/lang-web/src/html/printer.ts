import type { DefaultTreeAdapterMap } from "parse5";
import type {
  AutoQuoteHints,
  Doc,
  FormatContext,
  FormatResult,
  LanguageId,
  QuoteMode
} from "@the-zone-beautiful/core";
import {
  concat,
  hardline,
  hasLineBreakBetween,
  ifBreak,
  indent,
  join,
  line,
  preserveGroup,
  scanSourceQuotes,
  softline,
  verbatim
} from "@the-zone-beautiful/core";
import { formatHtmlAttribute, escapeHtmlText } from "./entities.js";
import {
  countHtmlCommentsInNode,
  isHtmlIgnoreComment,
  isHtmlIgnoreEnd,
  isHtmlIgnoreStart
} from "./ignore.js";
import {
  HTML_VOID_ELEMENTS,
  type HtmlChildNode,
  type HtmlCommentNode,
  type HtmlDocument,
  type HtmlDocumentFragment,
  type HtmlElement,
  type HtmlParsedAst,
  type HtmlTextNode
} from "./parser.js";

const RAW_PRESERVE_TAGS = new Set(["pre", "textarea", "code", "kbd", "samp"]);

const INLINE_TAGS = new Set([
  "a",
  "abbr",
  "b",
  "bdi",
  "bdo",
  "br",
  "cite",
  "code",
  "data",
  "del",
  "dfn",
  "em",
  "i",
  "img",
  "input",
  "ins",
  "kbd",
  "label",
  "mark",
  "q",
  "rp",
  "rt",
  "ruby",
  "s",
  "samp",
  "small",
  "span",
  "strong",
  "sub",
  "sup",
  "time",
  "u",
  "var",
  "wbr"
]);

const SKIPPED_SCRIPT_TYPES = new Set([
  "application/json",
  "application/ld+json",
  "importmap",
  "speculationrules",
  "text/template",
  "text/html"
]);

function isWhitespaceOnlyText(node: HtmlChildNode): node is HtmlTextNode {
  if (node.nodeName !== "#text") {
    return false;
  }
  const value = (node as HtmlTextNode).value;
  for (let i = 0; i < value.length; i++) {
    const ch = value.charCodeAt(i);
    if (ch !== 32 && ch !== 9 && ch !== 10 && ch !== 13) {
      return false;
    }
  }
  return true;
}

function getAttrValue(el: HtmlElement, name: string): string | undefined {
  const found = el.attrs.find((a) => a.name.toLowerCase() === name.toLowerCase());
  return found?.value;
}

export function resolveEmbeddedScriptLanguage(el: HtmlElement): LanguageId | undefined {
  if (getAttrValue(el, "src") !== undefined) {
    return undefined;
  }
  const typeAttr = getAttrValue(el, "type")?.trim().toLowerCase();
  const langAttr = getAttrValue(el, "lang")?.trim().toLowerCase();
  if (typeAttr !== undefined && SKIPPED_SCRIPT_TYPES.has(typeAttr)) {
    return undefined;
  }
  if (
    langAttr === "ts" ||
    langAttr === "typescript" ||
    typeAttr === "text/typescript" ||
    typeAttr === "application/typescript"
  ) {
    return "typescript";
  }
  if (
    typeAttr === undefined ||
    typeAttr === "" ||
    typeAttr === "text/javascript" ||
    typeAttr === "application/javascript" ||
    typeAttr === "module"
  ) {
    return "javascript";
  }
  return undefined;
}

export function resolveEmbeddedStyleLanguage(el: HtmlElement): LanguageId {
  const typeAttr = getAttrValue(el, "type")?.trim().toLowerCase();
  const langAttr = getAttrValue(el, "lang")?.trim().toLowerCase();
  if (langAttr === "scss" || typeAttr === "text/scss") {
    return "scss";
  }
  return "css";
}

function printOpeningTag(
  el: HtmlElement,
  ctx: FormatContext,
  resolvedHtmlQuote: Exclude<QuoteMode, "auto">
): Doc {
  const tagName = el.tagName;
  const attrs = el.attrs;
  const isForeignSelfClosing =
    el.namespaceURI !== "http://www.w3.org/1999/xhtml" &&
    el.childNodes.length === 0 &&
    el.sourceCodeLocation?.startTag !== undefined &&
    ctx.source
      .slice(el.sourceCodeLocation.startTag.startOffset, el.sourceCodeLocation.startTag.endOffset)
      .trimEnd()
      .endsWith("/>");

  const closeFlat = isForeignSelfClosing ? " />" : ">";
  const closeBreak: Doc = ctx.config.bracketSameLine
    ? closeFlat
    : [softline, isForeignSelfClosing ? "/>" : ">"];

  if (attrs.length === 0) {
    return `<${tagName}${closeFlat}`;
  }

  const attrDocs = attrs.map((attr) =>
    formatHtmlAttribute(attr, el, ctx.source, resolvedHtmlQuote)
  );

  // Measure attribute breaks strictly across attributes (excluding `>`)
  let hasAttrBreak = false;
  const startTagLoc = el.sourceCodeLocation?.startTag;
  const attrLocMap = el.sourceCodeLocation?.attrs;
  if (
    startTagLoc &&
    attrLocMap &&
    hasLineBreakBetween(ctx.source, startTagLoc.startOffset, startTagLoc.endOffset)
  ) {
    let lastAttrEnd = -1;
    for (const key in attrLocMap) {
      const endOff = attrLocMap[key]!.endOffset;
      if (endOff > lastAttrEnd) {
        lastAttrEnd = endOff;
      }
    }
    if (lastAttrEnd !== -1) {
      const nameEnd = startTagLoc.startOffset + 1 + tagName.length;
      hasAttrBreak = hasLineBreakBetween(ctx.source, nameEnd, lastAttrEnd);
    }
  }

  const sep = ctx.config.singleAttributePerLine ? ifBreak(hardline, line) : line;

  return preserveGroup(ctx.config.lineBreaks.htmlAttributes, hasAttrBreak, [
    `<${tagName}`,
    indent([line, join(sep, attrDocs)]),
    ifBreak(closeBreak, closeFlat)
  ]);
}

function printTextNode(node: HtmlTextNode, trimEdges: boolean): string {
  const text = node.value;
  if (!/[\r\n]/.test(text)) {
    return escapeHtmlText(trimEdges ? text.trim() : text);
  }
  const hasLeadingSpace = !trimEdges && /^[ \t\r\n]/.test(text);
  const hasTrailingSpace = !trimEdges && /[ \t\r\n]$/.test(text);
  const collapsed = text.replace(/[\t \r\n]+/g, " ").trim();
  if (collapsed.length === 0) {
    return "";
  }
  const escaped = escapeHtmlText(collapsed);
  return `${hasLeadingSpace ? " " : ""}${escaped}${hasTrailingSpace ? " " : ""}`;
}

export async function printHtmlToDoc(
  parsed: HtmlParsedAst,
  ctx: FormatContext
): Promise<{ doc: Doc; printedCommentCount: number }> {
  let printedCommentCount = 0;

  // Pre-resolve embedded <script> and <style> blocks sequentially so AST-to-Doc
  // traversal stays synchronous without per-element Promise allocations.
  interface EmbeddedTask {
    readonly el: HtmlElement;
    readonly targetLang: LanguageId;
    readonly rawBody: string;
    readonly depth: number;
    readonly bodyStart: number;
  }

  const embeddedTasks: EmbeddedTask[] = [];
  const collectEmbedded = (nodes: readonly HtmlChildNode[], depth: number): void => {
    let skipNext = false;
    let i = 0;
    while (i < nodes.length) {
      const node = nodes[i]!;
      if (node.nodeName === "#comment" && isHtmlIgnoreStart((node as HtmlCommentNode).data)) {
        let endIdx = -1;
        for (let j = i + 1; j < nodes.length; j++) {
          const cand = nodes[j]!;
          if (cand.nodeName === "#comment" && isHtmlIgnoreEnd((cand as HtmlCommentNode).data)) {
            endIdx = j;
            break;
          }
        }
        if (endIdx !== -1) {
          i = endIdx + 1;
          continue;
        }
      }
      if (isWhitespaceOnlyText(node)) {
        i++;
        continue;
      }
      if (node.nodeName === "#comment") {
        if (isHtmlIgnoreComment((node as HtmlCommentNode).data)) {
          skipNext = true;
        }
        i++;
        continue;
      }
      if ("tagName" in node) {
        if (skipNext) {
          skipNext = false;
          i++;
          continue;
        }
        const el = node as HtmlElement;
        const tagLower = el.tagName.toLowerCase();
        const loc = el.sourceCodeLocation;
        if (!loc && (tagLower === "html" || tagLower === "head" || tagLower === "body")) {
          collectEmbedded(el.childNodes, depth);
          i++;
          continue;
        }
        if (tagLower === "script" || tagLower === "style") {
          const bodyStart = loc?.startTag?.endOffset;
          const bodyEnd = loc?.endTag?.startOffset;
          if (bodyStart !== undefined && bodyEnd !== undefined && bodyEnd >= bodyStart) {
            const rawBody = ctx.source.slice(bodyStart, bodyEnd);
            if (rawBody.trim().length > 0) {
              const targetLang =
                tagLower === "script"
                  ? resolveEmbeddedScriptLanguage(el)
                  : resolveEmbeddedStyleLanguage(el);
              if (targetLang) {
                embeddedTasks.push({ el, targetLang, rawBody, depth, bodyStart });
              }
            }
          }
          i++;
          continue;
        }
        const tpl = (el as unknown as { content?: HtmlDocumentFragment }).content;
        const children = tpl ? tpl.childNodes : el.childNodes;
        if (children.length > 0 && !RAW_PRESERVE_TAGS.has(tagLower)) {
          collectEmbedded(children, depth + 1);
        }
      }
      i++;
    }
  };

  const rootChildren = (parsed.root as HtmlDocument | HtmlDocumentFragment).childNodes;
  collectEmbedded(rootChildren, 0);

  const resolvedHtmlQuote: Exclude<QuoteMode, "auto"> =
    ctx.config.htmlQuotes === "auto"
      ? (ctx.autoQuoteHints?.htmlAttributes ??
        scanSourceQuotes(ctx.source, "html").anchors.htmlAttributes ??
        "double")
      : ctx.config.htmlQuotes;

  let embeddedHints: AutoQuoteHints | undefined = ctx.autoQuoteHints;
  if (
    embeddedTasks.length > 0 &&
    (ctx.config.quotes === "auto" || ctx.config.jsxQuotes === "auto")
  ) {
    const jsCombined = embeddedTasks
      .filter(
        (t) =>
          t.targetLang === "javascript" ||
          t.targetLang === "typescript" ||
          t.targetLang === "javascriptreact" ||
          t.targetLang === "typescriptreact"
      )
      .map((t) => t.rawBody)
      .join("\n");
    const cssCombined = embeddedTasks
      .filter((t) => t.targetLang === "css" || t.targetLang === "scss")
      .map((t) => t.rawBody)
      .join("\n");

    const jsAnchors =
      jsCombined.length > 0 ? scanSourceQuotes(jsCombined, "typescriptreact").anchors : {};
    const cssAnchors =
      cssCombined.length > 0 ? scanSourceQuotes(cssCombined, "scss").anchors : {};

    embeddedHints = {
      ...jsAnchors,
      ...cssAnchors,
      ...(ctx.autoQuoteHints ?? {})
    };
  }

  const resolvedEmbedded = new Map<
    HtmlElement,
    { readonly targetLang: LanguageId; readonly rawBody: string; readonly res: FormatResult }
  >();
  for (const task of embeddedTasks) {
    const res = await ctx.formatEmbedded(task.targetLang, task.rawBody, {
      baseIndentLevel: task.depth + 1,
      rangeOffset: task.bodyStart,
      ...(embeddedHints !== undefined ? { autoQuoteHints: embeddedHints } : {})
    });
    resolvedEmbedded.set(task.el, {
      targetLang: task.targetLang,
      rawBody: task.rawBody,
      res
    });
  }

  const printNodeList = (
    nodes: readonly HtmlChildNode[],
    opts: {
      readonly depth: number;
      readonly parentWillBreak: boolean;
      readonly isRoot?: boolean | undefined;
    }
  ): Doc[] => {
    const out: Doc[] = [];
    let skipNextElement = false;
    let prevSignificant: HtmlChildNode | undefined;
    let i = 0;

    while (i < nodes.length) {
      const node = nodes[i]!;

      // Check for <!-- tzone-ignore-start --> ... <!-- tzone-ignore-end -->
      if (node.nodeName === "#comment" && isHtmlIgnoreStart((node as HtmlCommentNode).data)) {
        const startComment = node as HtmlCommentNode;
        let endIdx = -1;
        for (let j = i + 1; j < nodes.length; j++) {
          const cand = nodes[j]!;
          if (cand.nodeName === "#comment" && isHtmlIgnoreEnd((cand as HtmlCommentNode).data)) {
            endIdx = j;
            break;
          }
        }
        if (endIdx !== -1) {
          const endComment = nodes[endIdx] as HtmlCommentNode;
          if (opts.parentWillBreak && prevSignificant) {
            out.push(hardline);
          }
          out.push(`<!--${startComment.data}-->`);
          printedCommentCount++;

          const sliceStart = startComment.sourceCodeLocation?.endOffset ?? 0;
          const sliceEnd = endComment.sourceCodeLocation?.startOffset ?? sliceStart;
          for (let k = i + 1; k < endIdx; k++) {
            printedCommentCount += countHtmlCommentsInNode(nodes[k]!);
          }
          out.push(verbatim(ctx.source.slice(sliceStart, sliceEnd)));
          out.push(`<!--${endComment.data}-->`);
          printedCommentCount++;
          prevSignificant = endComment;
          i = endIdx + 1;
          continue;
        }
      }

      if (isWhitespaceOnlyText(node)) {
        const val = node.value;
        const hasNewline = val.indexOf("\n") !== -1 || val.indexOf("\r") !== -1;
        if (!hasNewline && !opts.parentWillBreak && ctx.config.htmlWhitespaceSensitivity !== "ignore") {
          // Preserve single significant space between inline siblings
          const prevEl = prevSignificant && "tagName" in prevSignificant ? (prevSignificant as HtmlElement) : undefined;
          let nextNonWs: HtmlChildNode | undefined;
          for (let j = i + 1; j < nodes.length; j++) {
            if (!isWhitespaceOnlyText(nodes[j]!)) {
              nextNonWs = nodes[j]!;
              break;
            }
          }
          const nextEl = nextNonWs && "tagName" in nextNonWs ? (nextNonWs as HtmlElement) : undefined;
          if (
            (prevEl && INLINE_TAGS.has(prevEl.tagName.toLowerCase())) ||
            (nextEl && INLINE_TAGS.has(nextEl.tagName.toLowerCase())) ||
            ctx.config.htmlWhitespaceSensitivity === "strict"
          ) {
            out.push(" ");
          }
        } else if (opts.parentWillBreak && prevSignificant && hasNewline) {
          let nlCount = 0;
          for (let k = 0; k < val.length; k++) {
            if (val.charCodeAt(k) === 10) {
              nlCount++;
            }
          }
          if (nlCount >= 2) {
            let hasNext = false;
            for (let j = i + 1; j < nodes.length; j++) {
              if (!isWhitespaceOnlyText(nodes[j]!)) {
                hasNext = true;
                break;
              }
            }
            if (hasNext) {
              const blanks = Math.min(nlCount - 1, ctx.config.maxBlankLines);
              for (let b = 0; b < blanks; b++) {
                out.push(hardline);
              }
            }
          }
        }
        i++;
        continue;
      }

      if (opts.parentWillBreak && prevSignificant) {
        out.push(hardline);
      }

      if (skipNextElement && "tagName" in node) {
        skipNextElement = false;
        const el = node as HtmlElement;
        if (el.sourceCodeLocation) {
          printedCommentCount += countHtmlCommentsInNode(el);
          out.push(verbatim(ctx.source.slice(el.sourceCodeLocation.startOffset, el.sourceCodeLocation.endOffset)));
          prevSignificant = node;
          i++;
          continue;
        }
      }

      if (node.nodeName === "#comment") {
        const comment = node as HtmlCommentNode;
        printedCommentCount++;
        if (isHtmlIgnoreComment(comment.data)) {
          skipNextElement = true;
        }
        out.push(`<!--${comment.data}-->`);
        prevSignificant = node;
        i++;
        continue;
      }

      if (node.nodeName === "#documentType") {
        const dt = node as DefaultTreeAdapterMap["documentType"];
        out.push(`<!DOCTYPE ${dt.name || "html"}>`);
        prevSignificant = node;
        i++;
        continue;
      }

      if (node.nodeName === "#text" && "value" in node) {
        out.push(printTextNode(node as HtmlTextNode, opts.parentWillBreak));
        prevSignificant = node;
        i++;
        continue;
      }

      if ("tagName" in node) {
        out.push(printElement(node as HtmlElement, opts.depth));
        prevSignificant = node;
        i++;
        continue;
      }

      i++;
    }

    return out;
  };

  const printElement = (el: HtmlElement, depth: number): Doc => {
    const tagLower = el.tagName.toLowerCase();
    const loc = el.sourceCodeLocation;

    // Synthetic html/head/body nodes generated by parse5 when omitted from source
    if (!loc && (tagLower === "html" || tagLower === "head" || tagLower === "body")) {
      const childDocs = printNodeList(el.childNodes, {
        depth,
        parentWillBreak: true
      });
      return concat(childDocs);
    }

    const openingDoc = printOpeningTag(el, ctx, resolvedHtmlQuote);
    const isVoid = HTML_VOID_ELEMENTS.has(tagLower);
    const isForeignSelfClosing =
      el.namespaceURI !== "http://www.w3.org/1999/xhtml" &&
      el.childNodes.length === 0 &&
      loc?.startTag !== undefined &&
      ctx.source.slice(loc.startTag.startOffset, loc.startTag.endOffset).trimEnd().endsWith("/>");

    if (isVoid || isForeignSelfClosing) {
      return openingDoc;
    }

    // Embedded <script> / <style>
    if (tagLower === "script" || tagLower === "style") {
      const bodyStart = loc?.startTag?.endOffset;
      const bodyEnd = loc?.endTag?.startOffset;
      if (bodyStart !== undefined && bodyEnd !== undefined && bodyEnd >= bodyStart) {
        const rawBody = ctx.source.slice(bodyStart, bodyEnd);
        if (rawBody.trim().length === 0) {
          return concat([openingDoc, `</${el.tagName}>`]);
        }

        const pre = resolvedEmbedded.get(el);
        if (!pre) {
          return concat([openingDoc, verbatim(rawBody), `</${el.tagName}>`]);
        }

        const { targetLang, res: embeddedRes } = pre;
        if (!embeddedRes.ok) {
          ctx.warnings.push({
            code: "EMBEDDED_PARSE_FALLBACK",
            message: `Skipped formatting embedded <${tagLower}> (${embeddedRes.error.message}).`,
            languageId: targetLang,
            ...(embeddedRes.error.line !== undefined ? { line: embeddedRes.error.line } : {}),
            ...(embeddedRes.error.column !== undefined ? { column: embeddedRes.error.column } : {})
          });
          return concat([openingDoc, verbatim(rawBody), `</${el.tagName}>`]);
        }

        const embeddedLines = embeddedRes.formatted.replace(/\r\n/g, "\n").split("\n");
        return concat([
          openingDoc,
          indent([hardline, join(hardline, embeddedLines.map((l) => verbatim(l)))]),
          hardline,
          `</${el.tagName}>`
        ]);
      }
    }

    // Raw preformatted tags (<pre>, <textarea>, <code>, <kbd>, <samp>)
    if (RAW_PRESERVE_TAGS.has(tagLower) && loc?.startTag && loc?.endTag) {
      for (const c of el.childNodes) {
        printedCommentCount += countHtmlCommentsInNode(c);
      }
      const rawInner = ctx.source.slice(loc.startTag.endOffset, loc.endTag.startOffset);
      return concat([openingDoc, verbatim(rawInner), `</${el.tagName}>`]);
    }

    const templateContent = (el as unknown as { content?: HtmlDocumentFragment }).content;
    const children = templateContent ? templateContent.childNodes : el.childNodes;
    if (children.length === 0) {
      return concat([openingDoc, `</${el.tagName}>`]);
    }

    const sensitivity = ctx.config.htmlWhitespaceSensitivity;
    let hasInlineElementChild = false;
    let hasInlineTextChild = false;
    for (let k = 0; k < children.length; k++) {
      const c = children[k]!;
      if (!hasInlineElementChild && "tagName" in c) {
        if (INLINE_TAGS.has((c as HtmlElement).tagName.toLowerCase())) {
          hasInlineElementChild = true;
        }
      } else if (!hasInlineTextChild && c.nodeName === "#text" && !isWhitespaceOnlyText(c)) {
        hasInlineTextChild = true;
      }
      if (hasInlineElementChild && hasInlineTextChild) {
        break;
      }
    }

    const hasSourceBreak =
      loc?.startTag !== undefined &&
      loc?.endTag !== undefined &&
      hasLineBreakBetween(ctx.source, loc.startTag.endOffset, loc.endTag.startOffset);

    let shouldBreak: boolean;
    if (sensitivity === "strict") {
      shouldBreak = hasSourceBreak && !hasInlineElementChild && !hasInlineTextChild;
    } else if (sensitivity === "css") {
      if (INLINE_TAGS.has(tagLower)) {
        shouldBreak = hasSourceBreak && !hasInlineElementChild && !hasInlineTextChild;
      } else {
        shouldBreak =
          ctx.config.lineBreaks.htmlElements === "expand" ||
          (ctx.config.lineBreaks.htmlElements === "preserve" && hasSourceBreak);
      }
    } else {
      // ignore
      shouldBreak =
        ctx.config.lineBreaks.htmlElements === "expand" ||
        (ctx.config.lineBreaks.htmlElements === "preserve" && hasSourceBreak);
    }

    const childDocs = printNodeList(children, {
      depth: depth + 1,
      parentWillBreak: shouldBreak
    });

    if (childDocs.length === 0) {
      return concat([openingDoc, `</${el.tagName}>`]);
    }

    if (!shouldBreak) {
      // Keep inline contents directly inside tags when whitespace-sensitive
      if (
        sensitivity !== "ignore" &&
        (INLINE_TAGS.has(tagLower) || hasInlineElementChild || hasInlineTextChild)
      ) {
        return concat([openingDoc, ...childDocs, `</${el.tagName}>`]);
      }
      return preserveGroup(ctx.config.lineBreaks.htmlElements, hasSourceBreak, [
        openingDoc,
        indent([softline, ...childDocs]),
        softline,
        `</${el.tagName}>`
      ]);
    }

    return concat([
      openingDoc,
      indent([hardline, ...childDocs]),
      hardline,
      `</${el.tagName}>`
    ]);
  };

  const rootDocs = printNodeList(rootChildren, {
    depth: 0,
    parentWillBreak: true,
    isRoot: true
  });

  return { doc: concat(rootDocs), printedCommentCount };
}

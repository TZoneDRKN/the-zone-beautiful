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
  literalline,
  preserveGroup,
  scanSourceQuotes,
  softline,
  verbatim as coreVerbatim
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
  htmlElementEndOffset,
  type HtmlChildNode,
  type HtmlCommentNode,
  type HtmlDocument,
  type HtmlDocumentFragment,
  type HtmlElement,
  type HtmlParsedAst,
  type HtmlTextNode
} from "./parser.js";

/** Any start or end tag, quoted attribute values included. */
const TAG_PATTERN = /<\/?[A-Za-z](?:"[^"]*"|'[^']*'|[^<>"'])*>/g;

const RAW_PRESERVE_TAGS = new Set([
  "pre", "textarea", "code", "kbd", "samp", "iframe", "noembed", "noframes", "noscript", "xmp"
]);

const INLINE_TAGS = new Set([
  "a",
  "abbr",
  "b",
  "bdi",
  "bdo",
  "br",
  "button",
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
  "select",
  "small",
  "span",
  "strong",
  "sub",
  "sup",
  "textarea",
  "time",
  "u",
  "var",
  "wbr"
]);

/** Table wrappers parse5 inserts when the source omits them. They are never printed. */
const IMPLIED_TABLE_TAGS = new Set(["tbody", "colgroup"]);

const SKIPPED_SCRIPT_TYPES = new Set([
  "application/json",
  "application/ld+json",
  "importmap",
  "speculationrules",
  "text/template",
  "text/html"
]);

function isWhitespaceOnlyText(node: HtmlChildNode): boolean {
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

// A line that overflows after raw content must break the same groups it would break on the next format.
const verbatim = (text: string): Doc => ({ ...coreVerbatim(text), measureRest: true });

/** A multi-line comment keeps its trailing spaces and blank lines. */
const printComment = (data: string): Doc => (data.includes("\n") ? verbatim(`<!--${data}-->`) : `<!--${data}-->`);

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

export function resolveEmbeddedStyleLanguage(el: HtmlElement): LanguageId | undefined {
  const typeAttr = getAttrValue(el, "type")?.trim().toLowerCase();
  const langAttr = getAttrValue(el, "lang")?.trim().toLowerCase();
  if (langAttr === "scss" || typeAttr === "text/scss") {
    return "scss";
  }
  if (
    (langAttr === undefined || langAttr === "" || langAttr === "css") &&
    (typeAttr === undefined || typeAttr === "" || typeAttr === "text/css")
  ) {
    return "css";
  }
  return undefined;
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

function hasExpandableDescendant(el: HtmlElement): boolean {
  return el.childNodes.some((child) => {
    if (!("tagName" in child)) return false;
    const tag = child.tagName.toLowerCase();
    return (
      (!INLINE_TAGS.has(tag) && !HTML_VOID_ELEMENTS.has(tag) && child.childNodes.length > 0) ||
      hasExpandableDescendant(child)
    );
  });
}

function printTextNode(
  node: HtmlTextNode,
  trimLeading: boolean,
  trimTrailing: boolean,
  source: string
): string {
  // Print the source text as written so character references (&nbsp;, &copy;, ...) are never decoded.
  const loc = node.sourceCodeLocation;
  const fromSource = loc !== undefined && loc !== null;
  const text = fromSource ? source.slice(loc.startOffset, loc.endOffset) : node.value;
  const escapeText = fromSource ? (value: string): string => value : escapeHtmlText;
  if (!/[\r\n]/.test(text)) {
    let out = text;
    if (trimLeading) out = out.trimStart();
    if (trimTrailing) out = out.trimEnd();
    return escapeText(out);
  }
  const hasLeadingSpace = !trimLeading && /^[ \t\r\n]/.test(text);
  const hasTrailingSpace = !trimTrailing && /[ \t\r\n]$/.test(text);
  // Spaces within a line stay as written, or a line added by formatting would change them next time.
  const collapsed = text.replace(/[\t ]*[\r\n][\t \r\n]*/g, " ").trim();
  if (collapsed.length === 0) {
    return "";
  }
  const escaped = escapeText(collapsed);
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
      if (skipNext) {
        skipNext = false;
        i++;
        continue;
      }
      if ("tagName" in node) {
        const el = node as HtmlElement;
        const tagLower = el.tagName.toLowerCase();
        const loc = el.sourceCodeLocation;
        if (!loc && (tagLower === "html" || tagLower === "head" || tagLower === "body" || IMPLIED_TABLE_TAGS.has(tagLower))) {
          collectEmbedded(el.childNodes, depth);
          i++;
          continue;
        }
        if (tagLower === "script" || tagLower === "style") {
          const bodyStart = loc?.startTag?.endOffset;
          const bodyEnd = loc?.endTag?.startOffset;
          if (bodyStart !== undefined && bodyEnd !== undefined && bodyEnd >= bodyStart) {
            const rawBody = ctx.source.slice(bodyStart, bodyEnd);
            if (
              rawBody.trim().length > 0 &&
              !(tagLower === "style" && rawBody.trimStart().startsWith("<![CDATA["))
            ) {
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
      indentOutput: true,
      ...(embeddedHints !== undefined ? { autoQuoteHints: embeddedHints } : {})
    });
    resolvedEmbedded.set(task.el, {
      targetLang: task.targetLang,
      rawBody: task.rawBody,
      res
    });
  }

  const isInlineSensitiveNode = (n: HtmlChildNode): boolean =>
    n.nodeName === "#text" || ("tagName" in n && INLINE_TAGS.has((n as HtmlElement).tagName.toLowerCase()));

  const printNodeList = (
    nodes: readonly HtmlChildNode[],
    opts: {
      readonly depth: number;
      readonly parentWillBreak: boolean;
      readonly isBlockGroup?: boolean | undefined;
      readonly inlineContentSensitive?: boolean | undefined;
      readonly trimInlineEdges?: boolean | undefined;
      readonly trimTrailingEdge?: boolean | undefined;
      /** The list sits in a group that may stay flat: blocks separate with a break only when it does not. */
      readonly softBreaks?: boolean | undefined;
      readonly isRoot?: boolean | undefined;
    }
  ): Doc[] => {
    const out: Doc[] = [];
    let skipNextElement = false;
    let prevSignificant: HtmlChildNode | undefined;
    let sawNewlineSincePrev = false;
    let sawWhitespaceSincePrev = false;
    let i = 0;

    // Hand the whitespace swallowed by an omitted end tag back to the sibling list, where an explicit tag leaves it.
    // Strict mode keeps it inside the element, where it is significant.
    if (ctx.config.htmlWhitespaceSensitivity !== "strict") {
      nodes = nodes.flatMap((node) => {
        if (!("tagName" in node) || !node.sourceCodeLocation || node.sourceCodeLocation.endTag) return [node];
        // Only the whitespace: a </body> or </html> can follow, and it must not come back as text.
        const tail = ctx.source.slice(htmlElementEndOffset(node, ctx.source), node.sourceCodeLocation.endOffset);
        const gap = /^[ \t\r\n\f]*/.exec(tail)![0];
        return gap ? [node, { nodeName: "#text", value: gap } as HtmlTextNode] : [node];
      });
    }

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
          } else if (opts.isBlockGroup && prevSignificant) {
            out.push(softline);
          }
          out.push(printComment(startComment.data));
          printedCommentCount++;

          const sliceStart = startComment.sourceCodeLocation?.endOffset ?? 0;
          const sliceEnd = endComment.sourceCodeLocation?.startOffset ?? sliceStart;
          for (let k = i + 1; k < endIdx; k++) {
            printedCommentCount += countHtmlCommentsInNode(nodes[k]!);
          }
          out.push(verbatim(ctx.source.slice(sliceStart, sliceEnd)));
          out.push(printComment(endComment.data));
          printedCommentCount++;
          prevSignificant = endComment;
          sawNewlineSincePrev = false;
          sawWhitespaceSincePrev = false;
          i = endIdx + 1;
          continue;
        }
      }

      if (isWhitespaceOnlyText(node)) {
        const val = (node as HtmlTextNode).value;
        const hasNewline = val.indexOf("\n") !== -1 || val.indexOf("\r") !== -1;
        if (hasNewline) {
          sawNewlineSincePrev = true;
        }
        sawWhitespaceSincePrev = true;
        if (!opts.parentWillBreak && ctx.config.htmlWhitespaceSensitivity !== "ignore") {
          // Preserve single significant space between inline siblings (including newline-separated inline nodes)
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
            if (prevSignificant && nextNonWs) {
              out.push(" ");
            }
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

      // Skip empty synthetic html/head/body nodes before emitting any separator
      if ("tagName" in node) {
        const el = node as HtmlElement;
        const tagLower = el.tagName.toLowerCase();
        if (
          !el.sourceCodeLocation &&
          (tagLower === "html" || tagLower === "head" || tagLower === "body" || IMPLIED_TABLE_TAGS.has(tagLower))
        ) {
          // An implied table wrapper lives inside the table's own layout; the implied document wrappers always break.
          const synthDocs = printNodeList(
            el.childNodes,
            IMPLIED_TABLE_TAGS.has(tagLower) ? opts : { depth: opts.depth, parentWillBreak: true }
          );
          if (synthDocs.length > 0) {
            if (opts.parentWillBreak && prevSignificant) {
              out.push(hardline);
            } else if (opts.isBlockGroup && prevSignificant) {
              out.push(softline);
            }
            out.push(...synthDocs);
            prevSignificant = node;
            sawNewlineSincePrev = false;
            sawWhitespaceSincePrev = false;
          }
          i++;
          continue;
        }
      }

      if (prevSignificant) {
        if (opts.parentWillBreak) {
          if (
            opts.inlineContentSensitive &&
            (isInlineSensitiveNode(prevSignificant) || isInlineSensitiveNode(node))
          ) {
            if (sawNewlineSincePrev) {
              out.push(hardline);
            } else if (sawWhitespaceSincePrev) {
              out.push(" ");
            }
          } else if (opts.softBreaks) {
            out.push(sawWhitespaceSincePrev && ctx.config.htmlWhitespaceSensitivity === "strict" ? line : softline);
          } else {
            out.push(hardline);
          }
        } else if (opts.isBlockGroup) {
          // Text edges are trimmed in a block group, so the separator carries the space when flat.
          const spaced =
            (node.nodeName === "#text" &&
              (sawWhitespaceSincePrev || /^\s/.test((node as HtmlTextNode).value))) ||
            (prevSignificant.nodeName === "#text" &&
              (sawWhitespaceSincePrev || /\s$/.test((prevSignificant as HtmlTextNode).value)));
          out.push(spaced ? line : softline);
        }
      }

      if (skipNextElement) {
        skipNextElement = false;
        if ("tagName" in node) {
          const el = node as HtmlElement;
          if (el.sourceCodeLocation) {
            printedCommentCount += countHtmlCommentsInNode(el);
            const end = htmlElementEndOffset(el, ctx.source);
            out.push(verbatim(ctx.source.slice(el.sourceCodeLocation.startOffset, end)));
            prevSignificant = node;
            sawNewlineSincePrev = false;
            sawWhitespaceSincePrev = false;
            i++;
            continue;
          }
        } else if (node.nodeName === "#text" && "value" in node) {
          const txt = node as HtmlTextNode;
          out.push(verbatim(txt.value));
          prevSignificant = node;
          sawNewlineSincePrev = false;
          sawWhitespaceSincePrev = false;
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
        out.push(printComment(comment.data));
        prevSignificant = node;
        sawNewlineSincePrev = false;
        sawWhitespaceSincePrev = false;
        i++;
        continue;
      }

      if (node.nodeName === "#documentType") {
        const dt = node as DefaultTreeAdapterMap["documentType"];
        const dtParts = [`<!DOCTYPE ${dt.name || "html"}`];
        if (dt.publicId) {
          dtParts.push(` PUBLIC "${dt.publicId}"`);
          if (dt.systemId) {
            dtParts.push(` "${dt.systemId}"`);
          }
        } else if (dt.systemId) {
          dtParts.push(` SYSTEM "${dt.systemId}"`);
        }
        dtParts.push(">");
        out.push(dtParts.join(""));
        prevSignificant = node;
        sawNewlineSincePrev = false;
        sawWhitespaceSincePrev = false;
        i++;
        continue;
      }

      if (node.nodeName === "#text" && "value" in node) {
        let hasNextSignificant = false;
        for (let j = i + 1; j < nodes.length; j++) {
          if (!isWhitespaceOnlyText(nodes[j]!)) {
            hasNextSignificant = true;
            break;
          }
        }
        // A block group supplies its own separators (only "ignore" mode puts text in one).
        const trimLeading = opts.isBlockGroup || (opts.trimInlineEdges && !prevSignificant) ||
          (opts.parentWillBreak && (!prevSignificant || sawNewlineSincePrev || !opts.inlineContentSensitive));
        const trimTrailing = opts.isBlockGroup ||
          ((opts.trimInlineEdges || opts.trimTrailingEdge) && !hasNextSignificant) ||
          (opts.parentWillBreak && (!hasNextSignificant || !opts.inlineContentSensitive));
        out.push(printTextNode(node as HtmlTextNode, trimLeading, trimTrailing, ctx.source));
        prevSignificant = node;
        sawNewlineSincePrev = false;
        sawWhitespaceSincePrev = false;
        i++;
        continue;
      }

      if ("tagName" in node) {
        out.push(printElement(node as HtmlElement, opts.depth));
        prevSignificant = node;
        sawNewlineSincePrev = false;
        sawWhitespaceSincePrev = false;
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

        return concat([
          openingDoc,
          literalline,
          verbatim(embeddedRes.formatted.replace(/\r\n/g, "\n")),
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

    // A break between a child's attributes is not one in the content, and formatting can create it.
    // In "expand" a descendant that will break counts already, or only the next format would see it.
    const hasSourceBreak =
      loc?.startTag !== undefined &&
      ((ctx.config.lineBreaks.htmlElements === "expand" && hasExpandableDescendant(el)) ||
        /[\r\n]/.test(
        ctx.source
          .slice(loc.startTag.endOffset, loc.endTag?.startOffset ?? htmlElementEndOffset(el, ctx.source))
          .replace(TAG_PATTERN, "")
        ));

    // Whether the element breaks, given whether its content holds a line break.
    const breaksWhen = (broken: boolean): boolean => {
      const mode = ctx.config.lineBreaks.htmlElements;
      const hasInlineContent = hasInlineElementChild || hasInlineTextChild;
      if (sensitivity === "strict" || (sensitivity === "css" && INLINE_TAGS.has(tagLower))) {
        return broken && !hasInlineContent;
      }
      if (sensitivity === "css" && hasInlineContent) {
        return mode !== "collapse" && ((mode === "expand" && !hasInlineElementChild) || broken);
      }
      return mode === "expand" || (mode === "preserve" && broken);
    };
    const shouldBreak = breaksWhen(hasSourceBreak);
    // A block inside inline flow can still break on width or attributes. The next format would then
    // see a line break, so take the layout for it now, as a group that stays flat while all fits.
    const flowsInline =
      sensitivity !== "ignore" && (INLINE_TAGS.has(tagLower) || hasInlineElementChild || hasInlineTextChild);
    const mayBreak = !shouldBreak && flowsInline && breaksWhen(true) && hasExpandableDescendant(el);
    const inlineContentSensitive =
      (sensitivity === "strict" && (hasInlineElementChild || hasInlineTextChild)) ||
      (sensitivity === "css" && (INLINE_TAGS.has(tagLower) || hasInlineElementChild || hasInlineTextChild));

    const useInlineFlow = !shouldBreak && !mayBreak && flowsInline;

    const omittedEndTag = loc?.startTag !== undefined && loc?.endTag === undefined;
    const childDocs = printNodeList(children, {
      depth: depth + 1,
      parentWillBreak: shouldBreak || mayBreak,
      softBreaks: mayBreak,
      isBlockGroup: !shouldBreak && !mayBreak && !useInlineFlow,
      trimInlineEdges: sensitivity === "css" && !INLINE_TAGS.has(tagLower) &&
        ctx.config.lineBreaks.htmlElements === "collapse",
      trimTrailingEdge: omittedEndTag && sensitivity !== "strict",
      inlineContentSensitive
    });

    if (childDocs.length === 0) {
      return concat([openingDoc, `</${el.tagName}>`]);
    }

    if (!shouldBreak) {
      if (useInlineFlow) {
        return concat([openingDoc, ...childDocs, `</${el.tagName}>`]);
      }
      // Text edges are trimmed in here, so an edge space has to come from the break itself.
      const edge = (child: HtmlChildNode, space: RegExp): Doc =>
        child.nodeName === "#text" && !isWhitespaceOnlyText(child) && space.test((child as HtmlTextNode).value)
          ? line
          : softline;
      return preserveGroup(ctx.config.lineBreaks.htmlElements, hasSourceBreak, [
        openingDoc,
        indent([edge(children[0]!, /^\s/), ...childDocs]),
        omittedEndTag ? softline : edge(children[children.length - 1]!, /\s$/),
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
    isRoot: true,
    inlineContentSensitive: ctx.config.htmlWhitespaceSensitivity !== "ignore"
  });

  return { doc: concat(rootDocs), printedCommentCount };
}

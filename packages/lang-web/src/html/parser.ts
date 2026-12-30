import {
  parse,
  parseFragment,
  type DefaultTreeAdapterMap,
  type ParserOptions
} from "parse5";

export type HtmlDocument = DefaultTreeAdapterMap["document"];
export type HtmlDocumentFragment = DefaultTreeAdapterMap["documentFragment"];
export type HtmlNode = DefaultTreeAdapterMap["node"];
export type HtmlElement = DefaultTreeAdapterMap["element"];
export type HtmlChildNode = DefaultTreeAdapterMap["childNode"];
export type HtmlCommentNode = DefaultTreeAdapterMap["commentNode"];
export type HtmlTextNode = DefaultTreeAdapterMap["textNode"];

export interface HtmlParsedAst {
  readonly root: HtmlDocument | HtmlDocumentFragment;
  readonly isFullDocument: boolean;
  readonly commentCount: number;
}

export class HtmlSyntaxError extends Error {
  readonly line: number;
  readonly column: number;

  constructor(message: string, line: number, column: number) {
    super(message);
    this.name = "HtmlSyntaxError";
    this.line = line;
    this.column = column;
  }
}

const XHTML_NS = "http://www.w3.org/1999/xhtml";
const HTML_RAW_TEXT_ELEMENTS = new Set([
  "script", "style", "textarea", "title", "iframe", "noembed", "noframes", "noscript", "xmp"
]);

export const HTML_VOID_ELEMENTS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr"
]);

/** HTML5 elements whose closing tags may be legally omitted (WHATWG §13.1.2.4). */
export const HTML_OPTIONAL_END_TAG_ELEMENTS = new Set([
  "html",
  "head",
  "body",
  "li",
  "dt",
  "dd",
  "p",
  "rb",
  "rt",
  "rtc",
  "rp",
  "optgroup",
  "option",
  "colgroup",
  "thead",
  "tbody",
  "tfoot",
  "tr",
  "td",
  "th"
]);

/** End of an element's own source. With an omitted end tag parse5 ends it at the next token, so drop that whitespace. */
export function htmlElementEndOffset(el: HtmlElement, source: string): number {
  const loc = el.sourceCodeLocation!;
  let end = loc.endOffset;
  if (!loc.endTag) {
    // parse5 ends an unclosed <body> at its start tag, so its last descendants can reach further.
    let last: HtmlChildNode | undefined = el.childNodes[el.childNodes.length - 1];
    while (last) {
      end = Math.max(end, last.sourceCodeLocation?.endOffset ?? 0);
      last = "childNodes" in last ? last.childNodes[last.childNodes.length - 1] : undefined;
    }
    // A </body> or </html> can fall inside the range; neither belongs to the unclosed element.
    const documentClose = /(?:<\/(?:body|html)\s*>\s*)+$/i.exec(source.slice(loc.startOffset, end));
    if (documentClose) end = loc.startOffset + documentClose.index;
    while (end > loc.startOffset && " \t\r\n\f".includes(source[end - 1]!)) end--;
  }
  return end;
}

const FATAL_PARSE5_ERRORS = new Set([
  "eof-in-tag",
  "eof-in-comment",
  "eof-in-script-html-comment-like-text",
  "eof-before-tag-name",
  "eof-in-cdata",
  "eof-in-doctype",
  "abrupt-closing-of-empty-comment",
  "incorrectly-closed-comment",
  "unexpected-character-in-attribute-name",
  "unexpected-character-in-unquoted-attribute-value",
  "unexpected-equals-sign-before-attribute-name",
  "missing-end-tag-name",
  "missing-attribute-value",
  "missing-whitespace-between-attributes",
  "unexpected-question-mark-instead-of-tag-name",
  "unexpected-solidus-in-tag",
  "end-tag-with-attributes",
  "end-tag-with-trailing-solidus",
  "duplicate-attribute",
  "incorrectly-opened-comment"
]);

/** Token-aware check for <!doctype, <html>, <head>, or <body> outside comments/attrs/scripts. */
export function detectFullHtmlDocument(source: string): boolean {
  const len = source.length;
  let i = 0;

  while (i < len) {
    const lt = source.indexOf("<", i);
    if (lt === -1) {
      return false;
    }

    if (source.startsWith("<!--", lt)) {
      const endComment = source.indexOf("-->", lt + 4);
      if (endComment === -1) {
        return false;
      }
      i = endComment + 3;
      continue;
    }

    const nextChar = source.charCodeAt(lt + 1);
    if (nextChar === 47) {
      // Closing tag '</...>'
      const gt = source.indexOf(">", lt + 2);
      i = gt === -1 ? len : gt + 1;
      continue;
    }

    let rawTag: string | undefined;
    if (nextChar === 33 /* ! */) {
      const sliceAfterLt = source.slice(lt + 1, lt + 10).toLowerCase();
      if (/^!doctype[\s>]/.test(sliceAfterLt)) {
        return true;
      }
    } else if (
      nextChar === 104 /* h */ ||
      nextChar === 72 /* H */ ||
      nextChar === 98 /* b */ ||
      nextChar === 66 /* B */ ||
      nextChar === 115 /* s */ ||
      nextChar === 83 /* S */
    ) {
      const sliceAfterLt = source.slice(lt + 1, lt + 10).toLowerCase();
      if (/^(html|head|body)([\s/>]|$)/.test(sliceAfterLt)) {
        return true;
      }
      const rawMatch = /^(script|style)(?=[\s/>])/.exec(sliceAfterLt);
      if (rawMatch) {
        rawTag = rawMatch[1];
      }
    }

    let pos = lt + 1;
    let inSingle = false;
    let inDouble = false;
    while (pos < len) {
      const ch = source[pos]!;
      if (inSingle) {
        if (ch === "'") inSingle = false;
      } else if (inDouble) {
        if (ch === '"') inDouble = false;
      } else if (ch === "'") {
        inSingle = true;
      } else if (ch === '"') {
        inDouble = true;
      } else if (ch === ">") {
        pos++;
        break;
      }
      pos++;
    }

    if (rawTag) {
      const closePattern = new RegExp(`</${rawTag}\\s*>`, "i");
      const closeMatch = closePattern.exec(source.slice(pos));
      if (!closeMatch) {
        return false;
      }
      i = pos + closeMatch.index + closeMatch[0].length;
      continue;
    }

    i = pos;
  }

  return false;
}

/** Rejects any tag in the source that the tree does not account for: printing would delete it. */
function validateStrayTags(
  source: string,
  matchedStartOffsets: ReadonlySet<number>,
  matchedEndOffsets: ReadonlySet<number>,
  rawSpans: readonly { readonly start: number; readonly end: number }[]
): void {
  const len = source.length;
  let i = 0;
  let rawIdx = 0;

  while (i < len) {
    while (rawIdx < rawSpans.length && rawSpans[rawIdx]!.end <= i) {
      rawIdx++;
    }
    const rawSpan = rawSpans[rawIdx];
    if (rawSpan && i >= rawSpan.start && i < rawSpan.end) {
      i = rawSpan.end;
      continue;
    }

    const lt = source.indexOf("<", i);
    if (lt === -1) {
      break;
    }
    if (rawSpan && lt >= rawSpan.start && lt < rawSpan.end) {
      i = rawSpan.end;
      continue;
    }

    if (source.startsWith("<!--", lt)) {
      const endComment = source.indexOf("-->", lt + 4);
      i = endComment === -1 ? len : endComment + 3;
      continue;
    }

    if (source.startsWith("<![CDATA[", lt)) {
      const endCdata = source.indexOf("]]>", lt + 9);
      i = endCdata === -1 ? len : endCdata + 3;
      continue;
    }

    const nextCh = source[lt + 1];
    const isEndTag = nextCh === "/" && /[A-Za-z]/.test(source[lt + 2] ?? "");
    const isStartTag = /[A-Za-z]/.test(nextCh ?? "");
    if (isEndTag ? !matchedEndOffsets.has(lt) : isStartTag && !matchedStartOffsets.has(lt)) {
      const lines = source.slice(0, lt).split("\n");
      const gt = source.indexOf(">", lt + 2);
      const tagSlice = source.slice(lt, gt === -1 ? Math.min(len, lt + 20) : gt + 1);
      throw new HtmlSyntaxError(
        isEndTag
          ? `Unexpected closing HTML tag ${tagSlice}.`
          : `Unexpected HTML tag ${tagSlice}: it is not allowed here and would be lost.`,
        lines.length,
        (lines[lines.length - 1]?.length ?? 0) + 1
      );
    }
    if (isEndTag) {
      const gt = source.indexOf(">", lt + 2);
      i = gt === -1 ? len : gt + 1;
      continue;
    }

    if (nextCh && /[A-Za-z!]/.test(nextCh)) {
      let pos = lt + 2;
      let quote: string | undefined;
      while (pos < len) {
        const ch = source[pos]!;
        if (quote) {
          if (ch === quote) quote = undefined;
        } else if (ch === '"' || ch === "'") {
          quote = ch;
        } else if (ch === ">") {
          pos++;
          break;
        }
        pos++;
      }
      i = pos;
      continue;
    }

    i = lt + 1;
  }
}

/**
 * parse5 appends the whitespace after `</body>` and `</html>` to the text before them, so that text's
 * source range swallows the closing tags and printing it would write them twice. Cut it back.
 * Anything else after the tags stays, and the file is rejected rather than rearranged.
 */
function cutTextAtDocumentEnd(node: HtmlTextNode, source: string): void {
  const loc = node.sourceCodeLocation;
  const parent = node.parentNode as HtmlElement | null;
  // In <title> and friends a `</body>` is literal text.
  if (!loc || !parent || HTML_RAW_TEXT_ELEMENTS.has(parent.nodeName)) return;

  const raw = source.slice(loc.startOffset, loc.endOffset);
  const close = /<\/(?:body|html)\s*>/i.exec(raw);
  if (!close) return;
  const tail = raw.slice(close.index);
  if (!/^(?:\s|<\/(?:body|html)\s*>|<!--[\s\S]*?-->)*$/i.test(tail)) return;

  const appended = tail.replace(/<!--[\s\S]*?-->|<[^>]*>/g, "").replace(/\r\n?/g, "\n");
  node.value = node.value.slice(0, node.value.length - appended.length);
  loc.endOffset = loc.startOffset + close.index;
}

/**
 * Text that parse5 moves out of a stray table tag still falls inside that tag's source range.
 * The element ends where its next sibling starts.
 */
function cutElementAtSibling(el: HtmlElement): void {
  const loc = el.sourceCodeLocation;
  const siblings = (el.parentNode as HtmlElement | null)?.childNodes;
  if (!loc?.startTag || loc.endTag || !siblings) return;

  const next = siblings[siblings.indexOf(el) + 1]?.sourceCodeLocation;
  if (next && next.startOffset >= loc.startTag.endOffset && next.startOffset < loc.endOffset) {
    loc.endOffset = next.startOffset;
  }
}

function validateAndCountTree(root: HtmlDocument | HtmlDocumentFragment, source: string): number {
  let commentCount = 0;
  const stack: HtmlNode[] = [...root.childNodes];
  const matchedStartOffsets = new Set<number>();
  const matchedEndOffsets = new Set<number>();
  const rawSpans: Array<{ start: number; end: number }> = [];

  while (stack.length > 0) {
    const node = stack.pop()!;
    if (node.nodeName === "#comment") {
      commentCount++;
      continue;
    }
    if (node.nodeName === "#text") {
      cutTextAtDocumentEnd(node as HtmlTextNode, source);
      continue;
    }
    if ("tagName" in node) {
      const el = node as HtmlElement;
      const loc = el.sourceCodeLocation;
      const tagLower = el.tagName.toLowerCase();
      const isForeign = el.namespaceURI !== XHTML_NS;
      const isVoid = HTML_VOID_ELEMENTS.has(tagLower);
      const isOptionalEnd = HTML_OPTIONAL_END_TAG_ELEMENTS.has(tagLower);

      if (loc !== undefined && loc !== null && !loc.endTag) {
        if (isForeign) {
          const isSelfClosed =
            loc.startTag !== undefined &&
            source.slice(loc.startTag.startOffset, loc.startTag.endOffset).trimEnd().endsWith("/>");
          if (!isSelfClosed) {
            throw new HtmlSyntaxError(
              `Unclosed foreign tag <${el.tagName}>.`,
              loc.startLine,
              loc.startCol
            );
          }
        } else if (!isVoid && !isOptionalEnd) {
          throw new HtmlSyntaxError(
            `Unclosed HTML tag <${el.tagName}>.`,
            loc.startLine,
            loc.startCol
          );
        }
      }

      cutElementAtSibling(el);
      if (loc) matchedStartOffsets.add(loc.startOffset);

      if (loc?.endTag) {
        matchedEndOffsets.add(loc.endTag.startOffset);
        if (loc.startTag && !isForeign && HTML_RAW_TEXT_ELEMENTS.has(tagLower)) {
          rawSpans.push({ start: loc.startTag.endOffset, end: loc.endTag.startOffset });
        }
      }

      if (el.childNodes && el.childNodes.length > 0) {
        for (let i = el.childNodes.length - 1; i >= 0; i--) {
          stack.push(el.childNodes[i]!);
        }
      }
      // Also inspect <template> documentFragment content if present
      const tplContent = (el as unknown as { content?: HtmlDocumentFragment }).content;
      if (tplContent && tplContent.childNodes.length > 0) {
        for (let i = tplContent.childNodes.length - 1; i >= 0; i--) {
          stack.push(tplContent.childNodes[i]!);
        }
      }
    }
  }

  rawSpans.sort((a, b) => a.start - b.start);
  validateStrayTags(source, matchedStartOffsets, matchedEndOffsets, rawSpans);

  return commentCount;
}

/** Parses HTML5 source using parse or parseFragment and fails closed on structural errors. */
export function parseHtmlSource(source: string): HtmlParsedAst {
  const isFullDocument = detectFullHtmlDocument(source);
  let fatalError: HtmlSyntaxError | undefined;

  const options: ParserOptions<DefaultTreeAdapterMap> = {
    sourceCodeLocationInfo: true,
    onParseError(err) {
      if (!fatalError && FATAL_PARSE5_ERRORS.has(err.code)) {
        fatalError = new HtmlSyntaxError(
          `HTML syntax error (${err.code}).`,
          err.startLine,
          err.startCol
        );
      }
    }
  };

  const root = isFullDocument ? parse(source, options) : parseFragment(source, options);

  if (fatalError) {
    throw fatalError;
  }

  const commentCount = validateAndCountTree(root, source);
  return { root, isFullDocument, commentCount };
}

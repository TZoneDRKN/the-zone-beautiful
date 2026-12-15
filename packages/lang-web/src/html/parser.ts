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
  "end-tag-with-trailing-solidus"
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

function validateAndCountTree(root: HtmlDocument | HtmlDocumentFragment): number {
  let commentCount = 0;
  const stack: HtmlNode[] = [...root.childNodes];

  while (stack.length > 0) {
    const node = stack.pop()!;
    if (node.nodeName === "#comment") {
      commentCount++;
      continue;
    }
    if ("tagName" in node) {
      const el = node as HtmlElement;
      const loc = el.sourceCodeLocation;
      const isForeign = el.namespaceURI !== XHTML_NS;
      const isVoid = HTML_VOID_ELEMENTS.has(el.tagName.toLowerCase());

      if (loc !== undefined && loc !== null && !isForeign && !isVoid && !loc.endTag) {
        throw new HtmlSyntaxError(
          `Unclosed HTML tag <${el.tagName}>.`,
          loc.startLine,
          loc.startCol
        );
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

  const commentCount = validateAndCountTree(root);
  return { root, isFullDocument, commentCount };
}

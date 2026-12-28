import type { EnclosingRangeMatch, FormatContext } from "@the-zone-beautiful/core";
import {
  htmlElementEndOffset,
  type HtmlDocument,
  type HtmlDocumentFragment,
  type HtmlElement,
  type HtmlParsedAst
} from "./parser.js";
import { resolveEmbeddedScriptLanguage, resolveEmbeddedStyleLanguage } from "./printer.js";

function computeIndentLevel(source: string, offset: number, tabWidth: number): number {
  const lineStart = source.lastIndexOf("\n", Math.max(0, offset - 1)) + 1;
  let cols = 0;
  for (let i = lineStart; i < offset; i++) {
    const ch = source[i];
    if (ch === " ") cols += 1;
    else if (ch === "\t") cols += tabWidth;
    else break;
  }
  return Math.floor(cols / Math.max(1, tabWidth));
}

/** Finds the smallest enclosing HTML element or embedded <script>/<style> block for range formatting. */
export function findHtmlEnclosingRange(
  parsed: HtmlParsedAst,
  startOffset: number,
  endOffset: number,
  ctx: FormatContext
): EnclosingRangeMatch | null {
  const selStart = Math.max(0, Math.min(startOffset, endOffset));
  const selEnd = Math.max(selStart, Math.max(startOffset, endOffset));

  let best: HtmlElement | null = null;
  let bestDepth = 0;

  const visit = (nodes: readonly unknown[], depth: number): void => {
    for (const item of nodes) {
      if (!item || typeof item !== "object" || !("tagName" in item)) {
        continue;
      }
      const el = item as HtmlElement;
      const loc = el.sourceCodeLocation;
      const tplContent = (el as unknown as { content?: HtmlDocumentFragment }).content;
      const children = tplContent ? tplContent.childNodes : el.childNodes;
      if (loc && loc.startOffset <= selStart && loc.endOffset >= selEnd) {
        best = el;
        bestDepth = depth;
        if (children && children.length > 0) {
          visit(children, depth + 1);
        }
        return;
      }
      if (!loc && children && children.length > 0) {
        visit(children, depth);
      }
    }
  };

  visit((parsed.root as HtmlDocument | HtmlDocumentFragment).childNodes, 0);

  if (!best) {
    return null;
  }

  const matched = best as HtmlElement;
  const loc = matched.sourceCodeLocation;
  if (!loc) {
    return null;
  }

  const tagLower = matched.tagName.toLowerCase();
  if ((tagLower === "script" || tagLower === "style") && loc.startTag && loc.endTag) {
    const bodyStart = loc.startTag.endOffset;
    const bodyEnd = loc.endTag.startOffset;
    if (selStart >= bodyStart && selEnd <= bodyEnd) {
      const embeddedLang =
        tagLower === "script"
          ? resolveEmbeddedScriptLanguage(matched)
          : resolveEmbeddedStyleLanguage(matched);
      if (embeddedLang) {
        return {
          startOffset: bodyStart,
          endOffset: bodyEnd,
          baseIndentLevel: computeIndentLevel(ctx.source, loc.startOffset, ctx.config.tabWidth) + 1,
          embedded: {
            languageId: embeddedLang,
            startOffset: bodyStart,
            endOffset: bodyEnd
          }
        };
      }
    }
  }

  return {
    startOffset: loc.startOffset,
    endOffset: htmlElementEndOffset(matched, ctx.source),
    baseIndentLevel: computeIndentLevel(ctx.source, loc.startOffset, ctx.config.tabWidth)
  };
}

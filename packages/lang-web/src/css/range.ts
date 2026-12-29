import type { EnclosingRangeMatch } from "@the-zone-beautiful/core";
import type { ChildNode, Container } from "postcss";
import type { CssParsedAst } from "./parser.js";

function nodeOffsetSpan(node: ChildNode): { start: number; end: number } | null {
  const start = node.source?.start?.offset;
  const end = node.source?.end?.offset;
  if (start === undefined || end === undefined) {
    return null;
  }
  return { start, end };
}

function findTightestEnclosingBlock(
  container: Container,
  startOffset: number,
  endOffset: number
): { start: number; end: number } | null {
  for (const child of container.nodes ?? []) {
    if (child.type !== "rule" && child.type !== "atrule") {
      continue;
    }

    const span = nodeOffsetSpan(child);
    if (!span) {
      continue;
    }

    if (span.start <= startOffset && endOffset <= span.end) {
      if ("nodes" in child && child.nodes) {
        const inner = findTightestEnclosingBlock(child, startOffset, endOffset);
        if (inner) {
          return inner;
        }
      }
      return span;
    }
  }

  return null;
}

export function findCssEnclosingRange(
  parsed: CssParsedAst,
  startOffset: number,
  endOffset: number,
  source: string
): EnclosingRangeMatch | null {
  const selStart = Math.max(0, Math.min(startOffset, endOffset));
  const selEnd = Math.min(source.length, Math.max(startOffset, endOffset));
  const match = findTightestEnclosingBlock(parsed.root, selStart, selEnd);
  if (match) {
    return {
      startOffset: match.start,
      endOffset: match.end
    };
  }

  if (selStart >= 0 && selEnd <= source.length && selStart <= selEnd) {
    return {
      startOffset: 0,
      endOffset: source.length
    };
  }

  return null;
}

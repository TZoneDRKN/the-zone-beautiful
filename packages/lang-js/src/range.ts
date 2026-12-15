import * as t from "@babel/types";
import type { EnclosingRangeMatch, FormatContext } from "@the-zone-beautiful/core";

function isFormattableRangeNode(node: t.Node): boolean {
  if (node.type === "Program") {
    return false;
  }
  if (t.isStatement(node) || t.isDeclaration(node)) {
    return true;
  }
  return (
    node.type === "ObjectExpression" ||
    node.type === "ArrayExpression" ||
    node.type === "JSXElement" ||
    node.type === "JSXFragment" ||
    node.type === "ClassMethod" ||
    node.type === "ClassProperty" ||
    node.type === "ObjectMethod"
  );
}

function getDirectChildren(node: t.Node): t.Node[] {
  const keys = t.VISITOR_KEYS[node.type] ?? [];
  const out: t.Node[] = [];
  for (const key of keys) {
    const val = (node as unknown as Record<string, unknown>)[key];
    if (Array.isArray(val)) {
      for (const item of val) {
        if (item && typeof item === "object" && typeof (item as t.Node).type === "string") {
          out.push(item as t.Node);
        }
      }
    } else if (val && typeof val === "object" && typeof (val as t.Node).type === "string") {
      out.push(val as t.Node);
    }
  }
  return out;
}

function computeBaseIndentLevel(source: string, offset: number, tabWidth: number): number {
  const lineStart = source.lastIndexOf("\n", Math.max(0, offset - 1)) + 1;
  let visualCols = 0;
  for (let i = lineStart; i < offset; i++) {
    const ch = source[i];
    if (ch === " ") {
      visualCols += 1;
    } else if (ch === "\t") {
      visualCols += tabWidth;
    } else {
      break;
    }
  }
  return Math.floor(visualCols / Math.max(1, tabWidth));
}

/** Finds the smallest enclosing complete statement, declaration, or formattable container node. */
export function findJsEnclosingRange(
  file: t.File,
  startOffset: number,
  endOffset: number,
  ctx: FormatContext
): EnclosingRangeMatch | null {
  const selStart = Math.max(0, Math.min(startOffset, endOffset));
  const selEnd = Math.max(selStart, Math.max(startOffset, endOffset));

  let best: t.Node | null = null;

  const visit = (node: t.Node): void => {
    const nStart = node.start;
    const nEnd = node.end;
    if (typeof nStart !== "number" || typeof nEnd !== "number") {
      return;
    }
    if (nStart > selStart || nEnd < selEnd) {
      return;
    }
    if (isFormattableRangeNode(node)) {
      best = node;
    }
    for (const child of getDirectChildren(node)) {
      visit(child);
    }
  };

  visit(file.program);

  if (!best) {
    return null;
  }

  const matched = best as t.Node;
  const matchedStart = matched.start ?? 0;
  const matchedEnd = matched.end ?? matchedStart;
  const baseIndentLevel = computeBaseIndentLevel(ctx.source, matchedStart, ctx.config.tabWidth);
  const isExpressionOnly = t.isExpression(matched) && !t.isStatement(matched);

  return {
    startOffset: matchedStart,
    endOffset: matchedEnd,
    baseIndentLevel,
    ...(isExpressionOnly ? { isExpressionOnly: true } : {})
  };
}

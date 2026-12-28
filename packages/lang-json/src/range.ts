import type { EnclosingRangeMatch } from "@the-zone-beautiful/core";
import type { JsonParsedAst, JsonValueNode } from "./parser.js";

/** Finds the smallest object or array around the selection: only a whole value is a valid document to format. */
export function findJsonEnclosingRange(
  parsed: JsonParsedAst,
  startOffset: number,
  endOffset: number,
  source: string
): EnclosingRangeMatch | null {
  // The parser drops a byte order mark, so node offsets start after it.
  const bom = source.charCodeAt(0) === 0xfeff ? 1 : 0;
  const selStart = Math.min(startOffset, endOffset) - bom;
  const selEnd = Math.max(startOffset, endOffset) - bom;
  const contains = (node: JsonValueNode): boolean => node.start <= selStart && selEnd <= node.end;

  let match: JsonValueNode | undefined;
  let depth = -1;
  let node: JsonValueNode | undefined = parsed.root;
  while (node && (node.type === "object" || node.type === "array") && contains(node)) {
    match = node;
    depth++;
    const children: JsonValueNode[] =
      node.type === "object" ? node.properties.map((p) => p.value) : node.elements.map((e) => e.value);
    node = children.find(contains);
  }

  // A selection that only partly covers the document formats the root value.
  if (!match && selStart < parsed.root.end && selEnd > parsed.root.start) {
    match = parsed.root;
    depth = 0;
  }

  return match
    ? { startOffset: match.start + bom, endOffset: match.end + bom, baseIndentLevel: depth }
    : null;
}

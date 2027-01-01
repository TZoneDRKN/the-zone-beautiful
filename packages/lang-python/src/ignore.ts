import type { LogicalLine } from "./parser.js";

const DIRECTIVE = /^#\s*tzone-ignore(?:\s|$)/i;
const RANGE_START = /^#\s*tzone-ignore-start\s*$/i;
const RANGE_END = /^#\s*tzone-ignore-end\s*$/i;
const BRANCHES = new Set(["elif", "else", "except", "finally"]);

/** Which lines `tzone-ignore` comments protect. */
export function ignoredItems(items: readonly LogicalLine[]): boolean[] {
  const ignored = items.map(() => false);
  let inRange = false;
  items.forEach((item, index) => {
    if (inRange) {
      ignored[index] = true;
    }
    if (!item.isComment) {
      return;
    }
    const body = item.lines[0]!.tokens[0]!.text;
    if (RANGE_START.test(body)) {
      inRange = true;
    } else if (RANGE_END.test(body)) {
      inRange = false;
    } else if (DIRECTIVE.test(body)) {
      ignoreStatement(items, index + 1, ignored);
    }
  });
  return ignored;
}

/** The statement after a comment: its decorators, its body and its other branches. */
function ignoreStatement(items: readonly LogicalLine[], from: number, ignored: boolean[]): void {
  let index = from;
  while (items[index]?.isComment) {
    ignored[index++] = true;
  }
  const head = items[index];
  if (!head) {
    return;
  }
  let decorating = head.isDecorator;
  ignored[index++] = true;
  for (; index < items.length; index++) {
    const item = items[index]!;
    const branch = item.depth === head.depth && BRANCHES.has(item.lines[0]!.tokens[0]!.type);
    if (!item.isComment && item.depth <= head.depth && !branch && !decorating) {
      return;
    }
    if (!item.isComment && decorating) {
      decorating = item.isDecorator;
    }
    // A comment at this depth or above belongs to what follows.
    if (item.isComment && item.depth <= head.depth && !decorating) {
      return;
    }
    ignored[index] = true;
  }
}

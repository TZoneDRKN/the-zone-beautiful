import type { LogicalLine } from "./parser.js";

export interface BlankLineOptions {
  readonly maxBlankLines: number;
  readonly preserveEdgeBlankLines: boolean;
  readonly isStubFile: boolean;
}

/** The nearest code line above `index` at `depth` or shallower. */
function codeAbove(items: readonly LogicalLine[], index: number, depth: number): LogicalLine | undefined {
  for (let i = index - 1; i >= 0; i--) {
    const item = items[i]!;
    if (!item.isComment && item.depth <= depth) {
      return item;
    }
  }
  return undefined;
}

/** For a line that belongs to a definition's heading: its `def` or `class` line. */
function definitionStarting(items: readonly LogicalLine[], index: number): LogicalLine | undefined {
  const first = items[index]!;
  for (let i = index; i < items.length; i++) {
    const item = items[i]!;
    if (item.depth !== first.depth) {
      return undefined;
    }
    if (item.definition !== null) {
      return item;
    }
    // Comments belong only when they touch what follows, unless a decorator already started the heading.
    const decorated = item.isDecorator || codeAbove(items, i, Infinity)?.isDecorator === true;
    const attached = item.isComment && items[i + 1]?.blankBefore === 0;
    if (!item.isDecorator && !attached && !(item.isComment && decorated)) {
      return undefined;
    }
  }
  return undefined;
}

/** Whether the line above belongs to the same heading: a decorator, or a comment touching it. */
function insideHeading(items: readonly LogicalLine[], index: number): boolean {
  const item = items[index]!;
  const previous = items[index - 1]!;
  if (previous.depth !== item.depth || definitionStarting(items, index) === undefined) {
    return false;
  }
  if (previous.isDecorator) {
    return true;
  }
  if (!previous.isComment) {
    return false;
  }
  return item.blankBefore === 0 || codeAbove(items, index, Infinity)?.isDecorator === true;
}

/** Blank lines PEP 8 asks for between two things at this depth, if it asks for any. */
function required(items: readonly LogicalLine[], index: number, depth: number): number {
  if (depth === 0) {
    return 2;
  }
  return codeAbove(items, index, depth - 1)?.definition === "class" ? 1 : 0;
}

/** How many blank lines to print above `items[index]`, which is not the first of the file. */
export function blankLinesBefore(items: readonly LogicalLine[], index: number, options: BlankLineOptions): number {
  const item = items[index]!;
  const previous = items[index - 1]!;
  const written = Math.min(item.blankBefore, options.maxBlankLines);

  if (item.depth > previous.depth && !previous.isComment) {
    if (previous.definition === "class") {
      return Math.min(item.blankBefore, 1);
    }
    return options.preserveEdgeBlankLines ? written : 0;
  }
  if (insideHeading(items, index)) {
    return 0;
  }

  const starting = definitionStarting(items, index);
  const above = codeAbove(items, index, item.depth);
  // Only the first line after a body is "after" it; a comment in between already is.
  let first = index - 1;
  while (first >= 0 && items[first]!.depth > item.depth) {
    first--;
  }
  const ended = above?.definition !== null && above?.depth === item.depth && items[first] === above ? above : undefined;
  if (!starting && !ended) {
    return written;
  }

  const wanted = required(items, index, item.depth);
  if (wanted === 0) {
    return written;
  }
  // Stubs and overloads may stay together.
  if (options.isStubFile || (starting?.isStub === true && above?.isStub === true)) {
    return Math.min(item.blankBefore, 2);
  }
  return wanted;
}

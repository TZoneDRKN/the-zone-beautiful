import * as t from "@babel/types";
import {
  concat,
  hardline,
  ifBreak,
  indent,
  join,
  line,
  preserveGroup,
  softline,
  type Doc,
  type LineBreakMode
} from "@the-zone-beautiful/core";
import { hasLineBreakBetween } from "@the-zone-beautiful/core";
import {
  printDanglingComments,
  withComments,
  type JsPrintContext
} from "./context.js";
import { resolveObjectPropertyKeyPrint } from "../quotes.js";

export interface DelimitedListOptions<TItem extends t.Node> {
  readonly items: readonly (TItem | null)[];
  readonly openDelim: string;
  readonly closeDelim: string;
  readonly openEndOffset: number;
  readonly closeStartOffset: number;
  readonly mode: LineBreakMode;
  readonly bracketSpacing: boolean;
  readonly trailingCommaCategory: "es5" | "all" | "none";
  readonly containerNode: t.Node;
  readonly groupId?: symbol | undefined;
  /** Call arguments only: keep `fn(a, () => {...})` hugged when the source has no break around the items. */
  readonly hugArgs?: boolean;
  readonly printItem: (item: TItem, index: number) => Doc;
  readonly canHaveTrailingComma?: (lastItem: TItem) => boolean;
}

export function hasTrailingCommaInSource(
  source: string,
  lastItemEnd: number,
  closeStartOffset: number
): boolean {
  if (lastItemEnd < 0 || closeStartOffset <= lastItemEnd || closeStartOffset > source.length) {
    return false;
  }
  // Scan slice between lastItemEnd and closeStartOffset ignoring comments/whitespace
  const slice = source.slice(lastItemEnd, closeStartOffset);
  let i = 0;
  while (i < slice.length) {
    const ch = slice[i]!;
    const next = slice[i + 1];
    if (ch === "," ) {
      return true;
    }
    if (ch === "/" && next === "/") {
      const nl = slice.indexOf("\n", i + 2);
      if (nl === -1) break;
      i = nl + 1;
      continue;
    }
    if (ch === "/" && next === "*") {
      const close = slice.indexOf("*/", i + 2);
      if (close === -1) break;
      i = close + 2;
      continue;
    }
    i++;
  }
  return false;
}

function computeTrailingComma(
  ctx: JsPrintContext,
  category: "es5" | "all" | "none",
  lastItem: t.Node | null | undefined,
  closeStartOffset: number,
  canHaveTrailingComma?: (item: never) => boolean
): boolean {
  if (!lastItem || category === "none") {
    return false;
  }
  if (lastItem.type === "RestElement") {
    return false;
  }
  if (canHaveTrailingComma && !canHaveTrailingComma(lastItem as never)) {
    return false;
  }
  const tc = ctx.config.trailingComma;
  if (tc === "none") {
    return false;
  }
  if (tc === "all") {
    return true;
  }
  if (tc === "es5") {
    return category === "es5";
  }
  // preserve
  return hasTrailingCommaInSource(ctx.source, lastItem.end ?? 0, closeStartOffset);
}

function printEmptyContainer(
  openDelim: string,
  closeDelim: string,
  containerNode: t.Node,
  ctx: JsPrintContext
): Doc {
  const danglingComments = ctx.attachments.dangling.get(containerNode);
  const hasLineBreakDangling =
    danglingComments?.some((c) => c.type === "CommentLine" || c.value.includes("\n")) ?? false;
  const dangling = printDanglingComments(containerNode, ctx, { inline: !hasLineBreakDangling });
  if (dangling.length > 0) {
    if (hasLineBreakDangling) {
      return concat([openDelim, indent([hardline, ...dangling]), hardline, closeDelim]);
    }
    return concat([openDelim, ...dangling, closeDelim]);
  }
  return `${openDelim}${closeDelim}`;
}

/** Renders a Doc on a single line (groups never break, `line` becomes a space); hard lines are kept. */
function flattenDoc(doc: Doc): Doc {
  if (typeof doc === "string") {
    return doc;
  }
  if (Array.isArray(doc)) {
    return doc.map(flattenDoc);
  }
  const node = doc as Exclude<Doc, string | readonly Doc[]>;
  switch (node.type) {
    case "group":
      return flattenDoc(node.contents);
    case "indent":
    case "dedent":
    case "align":
    case "line-suffix":
      return { ...node, contents: flattenDoc(node.contents) };
    case "if-break":
      return flattenDoc(node.flatContents);
    case "line":
      return node.hard || node.literal ? node : node.soft ? "" : " ";
    case "fill":
      return { ...node, parts: node.parts.map(flattenDoc) };
    default:
      return node;
  }
}

function containsLineBreak(ctx: JsPrintContext, node: t.Node): boolean {
  return hasLineBreakBetween(ctx.source, node.start ?? 0, node.end ?? 0);
}

function isHuggableArg(node: t.Node, ctx: JsPrintContext): boolean {
  if (!containsLineBreak(ctx, node)) {
    return false;
  }
  switch (node.type) {
    case "ArrowFunctionExpression":
      return node.body.type === "BlockStatement";
    case "FunctionExpression":
    case "ObjectExpression":
    case "ArrayExpression":
      return true;
    case "CallExpression":
    case "OptionalCallExpression":
    case "NewExpression": {
      const lastArg = node.arguments[node.arguments.length - 1];
      return lastArg !== undefined && isHuggableArg(lastArg, ctx);
    }
    default:
      return false;
  }
}

/**
 * Returns the index of the first/last argument that may stay attached to the parentheses, or -1.
 * Requires no source break around the items and no comments, so only the hugged argument spans lines.
 */
function findHugIndex(
  items: readonly t.Node[],
  openEndOffset: number,
  closeStartOffset: number,
  ctx: JsPrintContext
): number {
  if (items.length === 0) {
    return -1;
  }
  const first = items[0]!;
  const last = items[items.length - 1]!;
  if (
    hasLineBreakBetween(ctx.source, openEndOffset, first.start ?? 0) ||
    hasLineBreakBetween(ctx.source, last.end ?? 0, closeStartOffset)
  ) {
    return -1;
  }
  for (let i = 0; i < items.length; i++) {
    const item = items[i]!;
    const next = items[i + 1];
    if (
      ctx.attachments.leading.get(item)?.length ||
      ctx.attachments.trailing.get(item)?.length ||
      (next && hasLineBreakBetween(ctx.source, item.end ?? 0, next.start ?? 0))
    ) {
      return -1;
    }
  }
  const lastIndex = items.length - 1;
  const candidates = isHuggableArg(last, ctx) ? [lastIndex] : [];
  if (items.length > 1 && isHuggableArg(first, ctx) && first.type !== "ObjectExpression" && first.type !== "ArrayExpression") {
    candidates.push(0);
  }
  for (const idx of candidates) {
    if (items.every((it, i) => i === idx || !containsLineBreak(ctx, it))) {
      return idx;
    }
  }
  return -1;
}

/** Formats a delimited container with container-level preserveBreak expansion and trailing commas. */
export function printDelimitedList<TItem extends t.Node>(
  opts: DelimitedListOptions<TItem>,
  ctx: JsPrintContext
): Doc {
  const { items, openDelim, closeDelim, containerNode } = opts;

  if (items.length === 0) {
    return printEmptyContainer(openDelim, closeDelim, containerNode, ctx);
  }

  const nonNullItems = items.filter((it): it is TItem => it !== null);
  const lastItem = items[items.length - 1] ?? null;

  if (opts.hugArgs && opts.mode === "preserve" && nonNullItems.length === items.length) {
    const hugIndex = findHugIndex(nonNullItems, opts.openEndOffset, opts.closeStartOffset, ctx);
    if (hugIndex >= 0 && printDanglingComments(containerNode, ctx).length === 0) {
      const docs: Doc[] = [];
      nonNullItems.forEach((item, i) => {
        if (i > 0) docs.push(", ");
        const printed = opts.printItem(item, i);
        docs.push(i === hugIndex ? printed : flattenDoc(printed));
      });
      return concat([opts.openDelim, ...docs, opts.closeDelim]);
    }
  }

  // Measure line breaks strictly across items inside delimiters (excluding outer comments)
  const firstStart = nonNullItems[0]?.start ?? opts.openEndOffset;
  const lastEnd = nonNullItems[nonNullItems.length - 1]?.end ?? opts.closeStartOffset;
  const hasSourceBreak =
    hasLineBreakBetween(ctx.source, opts.openEndOffset, firstStart) ||
    hasLineBreakBetween(ctx.source, firstStart, lastEnd) ||
    hasLineBreakBetween(ctx.source, lastEnd, opts.closeStartOffset);

  const shouldTrailingComma = computeTrailingComma(
    ctx,
    opts.trailingCommaCategory,
    lastItem,
    opts.closeStartOffset,
    opts.canHaveTrailingComma as ((item: never) => boolean) | undefined
  );

  const outerBreakPad = opts.bracketSpacing ? line : softline;

  const itemDocs: Doc[] = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (i > 0) {
      const prev = items[i - 1];
      const prevLeadingEnd =
        prev !== null && prev !== undefined
          ? (ctx.attachments.trailing.get(prev)?.at(-1)?.loc?.end.line ?? prev.loc?.end.line)
          : undefined;
      const itemLeadingStart =
        item !== null && item !== undefined
          ? (ctx.attachments.leading.get(item)?.[0]?.loc?.start.line ?? item.loc?.start.line)
          : undefined;
      const gap =
        prevLeadingEnd !== undefined && itemLeadingStart !== undefined
          ? itemLeadingStart - prevLeadingEnd
          : 1;
      itemDocs.push(",");
      itemDocs.push(line);
      if (gap > 1 && hasSourceBreak && opts.mode !== "collapse") {
        const extraBlanks = Math.min(gap - 1, ctx.config.maxBlankLines);
        for (let b = 0; b < extraBlanks; b++) {
          itemDocs.push(hardline);
        }
      }
    }
    if (item === null || item === undefined) {
      continue;
    }
    itemDocs.push(opts.printItem(item, i));
  }

  // Empty trailing array slot [a, ] always keeps its comma
  const hasTrailingEmptyHole = items[items.length - 1] === null;
  const commaDoc: Doc = hasTrailingEmptyHole
    ? ","
    : shouldTrailingComma
      ? ifBreak(",", "")
      : "";

  const dangling = printDanglingComments(containerNode, ctx);
  const danglingDoc: Doc =
    dangling.length > 0 ? [line, ...dangling] : "";

  return preserveGroup(opts.mode, hasSourceBreak, [
    openDelim,
    indent([outerBreakPad, ...itemDocs, commaDoc, danglingDoc]),
    opts.bracketSpacing ? line : softline,
    closeDelim
  ], { id: opts.groupId });
}

function getAlignableKeyWidth(
  prop: t.ObjectProperty,
  ctx: JsPrintContext,
  siblings: readonly t.Node[],
  isObjectExpression: boolean
): number | undefined {
  if (prop.shorthand || prop.computed) {
    return undefined;
  }
  if (
    hasLineBreakBetween(
      ctx.source,
      prop.value.start ?? 0,
      prop.value.end ?? 0
    )
  ) {
    return undefined;
  }
  const leading = ctx.attachments.leading.get(prop);
  const trailing = ctx.attachments.trailing.get(prop);
  if ((leading && leading.length > 0) || (trailing && trailing.length > 0)) {
    return undefined;
  }
  if (isObjectExpression) {
    const resolvedKey = resolveObjectPropertyKeyPrint(
      prop,
      ctx.config.quoteProps,
      siblings,
      ctx.resolvedQuotes.jsStrings
    );
    if (resolvedKey !== undefined) {
      return resolvedKey.length;
    }
  }
  if (prop.key.type === "Identifier") {
    return prop.key.name.length;
  }
  if (prop.key.type === "StringLiteral" || prop.key.type === "NumericLiteral") {
    const raw = (prop.key.extra as { raw?: string } | undefined)?.raw;
    return raw ? raw.length : String(prop.key.value).length + 2;
  }
  return undefined;
}

/** Prints function/method parameter lists using `lineBreaks.functionParams` and `trailingComma`. */
export function printFunctionParamsDoc(
  params: readonly t.Node[],
  ctx: JsPrintContext,
  parent:
    | t.FunctionDeclaration
    | t.FunctionExpression
    | t.ClassMethod
    | t.ClassPrivateMethod
    | t.ObjectMethod
    | t.TSDeclareMethod
): Doc {
  if (params.length === 0) {
    return printEmptyContainer("(", ")", parent, ctx);
  }
  const nameEnd = "key" in parent ? parent.key.end : parent.id?.end;
  const searchFrom = parent.typeParameters?.end ?? nameEnd ?? parent.start ?? 0;
  const openIdx = ctx.source.indexOf("(", searchFrom);
  const openEnd = openIdx >= 0 ? openIdx + 1 : searchFrom + 1;
  const lastParamEnd = params[params.length - 1]?.end ?? openEnd;
  const bodyStart = "body" in parent ? parent.body.start : undefined;
  const closeLimit = parent.returnType?.start ?? bodyStart ?? parent.end ?? lastParamEnd;
  const closeIdx = closeLimit > lastParamEnd ? ctx.source.lastIndexOf(")", closeLimit - 1) : -1;
  const closeStart = closeIdx >= lastParamEnd ? closeIdx : closeLimit;
  return printDelimitedList(
    {
      items: params,
      openDelim: "(",
      closeDelim: ")",
      openEndOffset: openEnd,
      closeStartOffset: closeStart,
      mode: ctx.config.lineBreaks.functionParams,
      bracketSpacing: false,
      trailingCommaCategory: "all",
      containerNode: parent,
      printItem: (p) => ctx.printNode(p, parent)
    },
    ctx
  );
}

/** Prints a single ObjectExpression property/method applying quoteProps and optional alignment padding. */
export function printObjectMemberWithKey(
  prop: t.Node,
  siblings: readonly t.Node[],
  isObjectExpression: boolean,
  padding: Doc,
  alignMode: "none" | "colon" | "value",
  ctx: JsPrintContext
): Doc | undefined {
  if (prop.type === "ObjectProperty") {
    if (
      prop.shorthand &&
      !prop.computed &&
      prop.key.type === "Identifier" &&
      prop.value.type === "Identifier" &&
      prop.key.name === prop.value.name
    ) {
      return prop.key.name;
    }
    if (prop.shorthand && prop.value.type === "AssignmentPattern") {
      return ctx.printNode(prop.value, prop);
    }

    let keyDoc: Doc;
    if (prop.computed) {
      keyDoc = concat(["[", ctx.printNode(prop.key, prop), "]"]);
    } else if (isObjectExpression) {
      const normalized = resolveObjectPropertyKeyPrint(
        prop,
        ctx.config.quoteProps,
        siblings,
        ctx.resolvedQuotes.jsStrings
      );
      keyDoc =
        normalized !== undefined
          ? withComments(prop.key, normalized, ctx)
          : ctx.printNode(prop.key, prop);
    } else {
      keyDoc = ctx.printNode(prop.key, prop);
    }

    const valDoc = ctx.printNode(prop.value, prop);
    return alignMode === "colon"
      ? concat([keyDoc, padding, ": ", valDoc])
      : concat([keyDoc, ": ", padding, valDoc]);
  }

  if (prop.type === "ObjectMethod") {
    const parts: Doc[] = [];
    if (prop.async) parts.push("async ");
    if (prop.kind === "get" || prop.kind === "set") parts.push(prop.kind, " ");
    if (prop.generator) parts.push("*");
    let keyDoc: Doc;
    if (prop.computed) {
      keyDoc = concat(["[", ctx.printNode(prop.key, prop), "]"]);
    } else if (isObjectExpression) {
      const normalized = resolveObjectPropertyKeyPrint(
        prop,
        ctx.config.quoteProps,
        siblings,
        ctx.resolvedQuotes.jsStrings
      );
      keyDoc =
        normalized !== undefined
          ? withComments(prop.key, normalized, ctx)
          : ctx.printNode(prop.key, prop);
    } else {
      keyDoc = ctx.printNode(prop.key, prop);
    }
    parts.push(
      keyDoc,
      prop.typeParameters ? ctx.printNode(prop.typeParameters, prop) : "",
      printFunctionParamsDoc(prop.params, ctx, prop),
      prop.returnType ? ctx.printNode(prop.returnType, prop) : "",
      ctx.config.placeOpenBraceOnNewLine ? hardline : " ",
      ctx.printNode(prop.body, prop)
    );
    return concat(parts);
  }

  return undefined;
}

/** Prints an ObjectExpression / ObjectPattern with container preserveBreak and optional contiguous alignment. */
export function printObjectLike(
  node: t.ObjectExpression | t.ObjectPattern,
  ctx: JsPrintContext
): Doc {
  const props = node.properties;
  if (props.length === 0) {
    return printEmptyContainer("{", "}", node, ctx);
  }

  const isObjectExpression = node.type === "ObjectExpression";
  const alignMode = isObjectExpression ? ctx.config.alignObjectProperties : "none";
  const openEnd = (node.start ?? 0) + 1;
  let closeStart = (node.end ?? 1) - 1;
  if (node.type === "ObjectPattern") {
    const afterPropsLimit =
      (node as t.ObjectPattern).typeAnnotation?.start ?? node.end ?? 1;
    const foundClose = ctx.source.lastIndexOf("}", afterPropsLimit - 1);
    if (foundClose >= (props[props.length - 1]?.end ?? openEnd)) {
      closeStart = foundClose;
    }
  }
  const groupId = alignMode === "none" ? undefined : Symbol();
  const keyWidths: Array<number | undefined> = props.map((p) =>
    alignMode !== "none" && p.type === "ObjectProperty"
      ? getAlignableKeyWidth(p, ctx, props, isObjectExpression)
      : undefined
  );

  const partitionMaxWidths: Array<number> = new Array(props.length).fill(0);
  if (alignMode !== "none") {
    let i = 0;
    while (i < props.length) {
      if (keyWidths[i] === undefined) {
        i++;
        continue;
      }
      let j = i;
      let maxW = keyWidths[i]!;
      while (j + 1 < props.length && keyWidths[j + 1] !== undefined) {
        const prev = props[j]!;
        const next = props[j + 1]!;
        const gap = prev.loc && next.loc ? next.loc.start.line - prev.loc.end.line : 1;
        if (gap > 1) {
          break;
        }
        j++;
        if (keyWidths[j]! > maxW) {
          maxW = keyWidths[j]!;
        }
      }
      // Only pad if >= 2 contiguous properties share the partition
      if (j > i) {
        for (let k = i; k <= j; k++) {
          partitionMaxWidths[k] = maxW;
        }
      }
      i = j + 1;
    }
  }

  return printDelimitedList<t.Node>(
    {
      items: props,
      openDelim: "{",
      closeDelim: "}",
      openEndOffset: openEnd,
      closeStartOffset: closeStart,
      mode: ctx.config.lineBreaks.objectLiteral,
      bracketSpacing: ctx.config.bracketSpacing,
      trailingCommaCategory: "es5",
      containerNode: node,
      groupId,
      canHaveTrailingComma: (last) => last.type !== "RestElement",
      printItem: (prop, idx) => {
        const kw = keyWidths[idx];
        const maxW = partitionMaxWidths[idx] ?? 0;
        const padding = kw !== undefined && maxW > kw
          ? ifBreak(" ".repeat(maxW - kw), "", { groupId })
          : "";
        const memberDoc = printObjectMemberWithKey(
          prop,
          props,
          isObjectExpression,
          padding,
          alignMode,
          ctx
        );
        if (memberDoc !== undefined) {
          return withComments(prop, memberDoc, ctx);
        }
        return ctx.printNode(prop, node);
      }
    },
    ctx
  );
}

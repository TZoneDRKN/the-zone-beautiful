import * as t from "@babel/types";
import {
  concat,
  hardline,
  hasLineBreakBetween,
  ifBreak,
  indent,
  join,
  line,
  preserveGroup,
  softline,
  verbatim,
  type Doc
} from "@the-zone-beautiful/core";
import { isIgnoreDirectiveComment } from "../ignore.js";
import { formatJsxStringLiteral } from "../quotes.js";
import {
  printDanglingComments,
  withComments,
  type JsPrintContext
} from "./context.js";

function isWhitespaceOnlyJsxText(node: t.JSXElement["children"][number]): node is t.JSXText {
  return node.type === "JSXText" && /^[\t \r\n]*$/.test(node.value) && /[\r\n]/.test(node.value);
}

function isJsxIgnoreContainer(
  node: t.JSXElement["children"][number],
  ctx: JsPrintContext
): boolean {
  if (node.type !== "JSXExpressionContainer" || node.expression.type !== "JSXEmptyExpression") {
    return false;
  }
  const dangling = ctx.attachments.dangling.get(node.expression);
  return Boolean(dangling?.some((c) => isIgnoreDirectiveComment(c)));
}

export function jsxElementWillBreak(
  node: t.JSXElement | t.JSXFragment,
  ctx: JsPrintContext
): boolean {
  const mode = ctx.config.lineBreaks.jsxElement;
  if (mode === "expand") {
    return node.children.some((c) => !isWhitespaceOnlyJsxText(c));
  }
  if (mode === "collapse") {
    return false;
  }
  const openEnd =
    node.type === "JSXElement" ? (node.openingElement.end ?? 0) : (node.openingFragment.end ?? 0);
  const closeStart =
    node.type === "JSXElement"
      ? (node.closingElement?.start ?? openEnd)
      : (node.closingFragment.start ?? openEnd);
  return closeStart > openEnd && hasLineBreakBetween(ctx.source, openEnd, closeStart);
}

function printJsxName(
  name: t.JSXIdentifier | t.JSXMemberExpression | t.JSXNamespacedName,
  ctx: JsPrintContext
): Doc {
  switch (name.type) {
    case "JSXIdentifier":
      return name.name;
    case "JSXMemberExpression":
      return concat([printJsxName(name.object, ctx), ".", name.property.name]);
    case "JSXNamespacedName":
      return `${name.namespace.name}:${name.name.name}`;
  }
}

function printJsxOpening(node: t.JSXOpeningElement, ctx: JsPrintContext): Doc {
  const nameDoc = printJsxName(node.name, ctx);
  const typeArgs = node.typeParameters ? ctx.printNode(node.typeParameters, node) : "";
  const attrs = node.attributes;

  if (attrs.length === 0) {
    return concat(["<", nameDoc, typeArgs, node.selfClosing ? " />" : ">"]);
  }

  const lastAttr = attrs[attrs.length - 1]!;
  // Measure breaks strictly across attribute span (exclude trailing `>` / `/>`)
  const hasAttrBreak = hasLineBreakBetween(
    ctx.source,
    node.typeParameters?.end ?? node.name.end ?? 0,
    lastAttr.end ?? 0
  );

  const attrDocs = attrs.map((attr) => ctx.printNode(attr, node));
  const sep = ctx.config.singleAttributePerLine ? ifBreak(hardline, line) : line;

  const closingFlat = node.selfClosing ? " />" : ">";
  const closingBreak = ctx.config.bracketSameLine
    ? node.selfClosing
      ? " />"
      : ">"
    : [softline, node.selfClosing ? "/>" : ">"];

  return preserveGroup(ctx.config.lineBreaks.jsxAttributes, hasAttrBreak, [
    "<",
    nameDoc,
    typeArgs,
    indent([line, join(sep, attrDocs)]),
    ifBreak(closingBreak, closingFlat)
  ]);
}

function printJsxChildren(
  children: readonly t.JSXElement["children"][number][],
  willBreak: boolean,
  ctx: JsPrintContext
): Doc[] {
  const out: Doc[] = [];
  let skipNextSignificant = false;
  let prevSignificantIndex = -1;

  for (let i = 0; i < children.length; i++) {
    const child = children[i]!;

    if (isWhitespaceOnlyJsxText(child)) {
      if (willBreak && prevSignificantIndex !== -1) {
        // Count blank lines inside whitespace-only separator between significant children
        const nlCount = (child.value.match(/\n/g) ?? []).length;
        if (nlCount >= 2) {
          // Check if another significant child follows
          let hasNext = false;
          for (let j = i + 1; j < children.length; j++) {
            if (!isWhitespaceOnlyJsxText(children[j]!)) {
              hasNext = true;
              break;
            }
          }
          if (hasNext) {
            const extraBlanks = Math.min(nlCount - 1, ctx.config.maxBlankLines);
            for (let b = 0; b < extraBlanks; b++) {
              out.push(hardline);
            }
          }
        }
      }
      continue;
    }

    if (willBreak && prevSignificantIndex !== -1) {
      out.push(hardline);
    }

    if (skipNextSignificant) {
      skipNextSignificant = false;
      const start = child.start ?? 0;
      const end = child.end ?? start;
      ctx.tracker.markRangePrinted(ctx.comments, start, end);
      out.push(verbatim(ctx.source.slice(start, end)));
      prevSignificantIndex = i;
      continue;
    }

    if (isJsxIgnoreContainer(child, ctx)) {
      skipNextSignificant = true;
    }

    out.push(ctx.printNode(child));
    prevSignificantIndex = i;
  }

  return out;
}

export function printJsxReturn(
  stmt: t.ReturnStatement,
  jsxArg: t.JSXElement | t.JSXFragment,
  semi: string,
  ctx: JsPrintContext
): Doc {
  const jsxDoc = ctx.printNode(jsxArg, stmt, "argument");
  const mode = ctx.config.returnParentheses;
  const willBreak = jsxElementWillBreak(jsxArg, ctx);

  if (mode === "always") {
    return concat(["return (", indent([hardline, jsxDoc]), hardline, ")", semi]);
  }
  if (mode === "auto" && willBreak) {
    return concat(["return (", indent([hardline, jsxDoc]), hardline, ")", semi]);
  }
  return concat(["return ", jsxDoc, semi]);
}

export function printJsxNode(node: t.Node, ctx: JsPrintContext): Doc | undefined {
  switch (node.type) {
    case "JSXIdentifier":
      return node.name;

    case "JSXMemberExpression":
      return printJsxName(node, ctx);

    case "JSXNamespacedName":
      return `${node.namespace.name}:${node.name.name}`;

    case "JSXAttribute": {
      const nameDoc = printJsxName(node.name, ctx);
      if (!node.value) {
        return nameDoc;
      }
      const valDoc =
        node.value.type === "StringLiteral"
          ? formatJsxStringLiteral(
              (node.value.extra as { raw?: string } | undefined)?.raw,
              node.value.value,
              ctx.resolvedQuotes.jsxAttributes
            )
          : ctx.printNode(node.value, node);
      return concat([nameDoc, "=", valDoc]);
    }

    case "JSXSpreadAttribute":
      return concat(["{...", ctx.printNode(node.argument, node), "}"]);

    case "JSXEmptyExpression": {
      const dangling = printDanglingComments(node, ctx, { inline: true });
      return dangling.length > 0 ? concat(dangling) : "";
    }

    case "JSXExpressionContainer":
      return concat(["{", ctx.printNode(node.expression, node), "}"]);

    case "JSXSpreadChild":
      return concat(["{...", ctx.printNode(node.expression, node), "}"]);

    case "JSXText": {
      if (/^[\t \r\n]*$/.test(node.value)) {
        return /[\r\n]/.test(node.value) ? "" : node.value;
      }
      if (!/[\r\n]/.test(node.value)) {
        return node.value;
      }
      // Multi-line text: trim boundary newline indentation while keeping meaningful text lines
      const lines = node.value
        .replace(/\r\n/g, "\n")
        .split("\n")
        .map((l) => l.trim())
        .filter((l) => l.length > 0);
      return join(hardline, lines);
    }

    case "JSXOpeningElement":
      return printJsxOpening(node, ctx);

    case "JSXClosingElement":
      return concat(["</", printJsxName(node.name, ctx), ">"]);

    case "JSXElement": {
      const openingDoc = withComments(node.openingElement, printJsxOpening(node.openingElement, ctx), ctx);
      if (node.openingElement.selfClosing || !node.closingElement) {
        return openingDoc;
      }
      const closingDoc = withComments(
        node.closingElement,
        concat(["</", printJsxName(node.closingElement.name, ctx), ">"]),
        ctx
      );
      const willBreak = jsxElementWillBreak(node, ctx);
      const childDocs = printJsxChildren(node.children, willBreak, ctx);
      if (childDocs.length === 0) {
        return concat([openingDoc, closingDoc]);
      }
      return preserveGroup(ctx.config.lineBreaks.jsxElement, willBreak, [
        openingDoc,
        indent([softline, ...childDocs]),
        softline,
        closingDoc
      ]);
    }

    case "JSXFragment": {
      const willBreak = jsxElementWillBreak(node, ctx);
      const childDocs = printJsxChildren(node.children, willBreak, ctx);
      if (childDocs.length === 0) {
        return "<></>";
      }
      return preserveGroup(ctx.config.lineBreaks.jsxElement, willBreak, [
        "<>",
        indent([softline, ...childDocs]),
        softline,
        "</>"
      ]);
    }

    default:
      return undefined;
  }
}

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

function isWhitespaceOnlyJsxText(node: t.JSXElement["children"][number]): boolean {
  return node.type === "JSXText" && /^[\t \r\n]*$/.test(node.value) && /[\r\n]/.test(node.value);
}

function endsWithJsxLineBreak(text: string): boolean {
  return /\r?\n[\t ]*$/.test(text);
}

function startsWithJsxLineBreak(text: string): boolean {
  return /^[\t ]*\r?\n/.test(text);
}

function countTrailingBlankLines(text: string): number {
  const match = /(?:\r?\n[\t ]*)+$/.exec(text);
  if (!match) {
    return 0;
  }
  const nlCount = (match[0].match(/\n/g) ?? []).length;
  return Math.max(0, nlCount - 1);
}

function countLeadingBlankLines(text: string): number {
  const match = /^(?:[\t ]*\r?\n)+/.exec(text);
  if (!match) {
    return 0;
  }
  const nlCount = (match[0].match(/\n/g) ?? []).length;
  return Math.max(0, nlCount - 1);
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
    const danglingComments = ctx.attachments.dangling.get(node);
    const hasLineBreakDangling =
      danglingComments?.some((c) => c.type === "CommentLine" || c.value.includes("\n")) ?? false;
    const dangling = printDanglingComments(node, ctx, { inline: !hasLineBreakDangling });
    if (dangling.length > 0) {
      if (hasLineBreakDangling) {
        return concat([
          "<",
          nameDoc,
          typeArgs,
          indent([hardline, ...dangling]),
          hardline,
          node.selfClosing ? "/>" : ">"
        ]);
      }
      return concat(["<", nameDoc, typeArgs, " ", ...dangling, node.selfClosing ? " />" : ">"]);
    }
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
  const closingBracket = node.selfClosing ? "/>" : ">";
  const lastAttrHasLineComment =
    ctx.attachments.trailing.get(lastAttr)?.some((comment) => comment.type === "CommentLine");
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
    lastAttrHasLineComment ? [hardline, closingBracket] : ifBreak(closingBreak, closingFlat)
  ]);
}

function printJsxChildren(
  children: readonly t.JSXElement["children"][number][],
  willBreak: boolean,
  ctx: JsPrintContext
): Doc[] {
  const out: Doc[] = [];
  let skipNextSignificant = false;
  let prevSignificant: t.JSXElement["children"][number] | null = null;
  let sawLineBreakSincePrev = false;

  for (let i = 0; i < children.length; i++) {
    const child = children[i]!;

    if (child.type === "JSXText" && isWhitespaceOnlyJsxText(child)) {
      if (prevSignificant !== null) {
        sawLineBreakSincePrev = true;
        if (willBreak) {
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
      }
      continue;
    }

    if (prevSignificant !== null) {
      const prevEndedWithBreak =
        prevSignificant.type === "JSXText" && endsWithJsxLineBreak(prevSignificant.value);
      const currStartedWithBreak =
        child.type === "JSXText" && startsWithJsxLineBreak(child.value);
      const hasSourceBreak = sawLineBreakSincePrev || prevEndedWithBreak || currStartedWithBreak;
      const expandBetweenNonText =
        ctx.config.lineBreaks.jsxElement === "expand" &&
        prevSignificant.type !== "JSXText" &&
        child.type !== "JSXText";

      if (willBreak && (hasSourceBreak || expandBetweenNonText)) {
        if (!sawLineBreakSincePrev) {
          const extraBlanks = Math.min(
            Math.max(
              prevSignificant.type === "JSXText" && prevEndedWithBreak
                ? countTrailingBlankLines(prevSignificant.value)
                : 0,
              child.type === "JSXText" && currStartedWithBreak
                ? countLeadingBlankLines(child.value)
                : 0
            ),
            ctx.config.maxBlankLines
          );
          for (let b = 0; b < extraBlanks; b++) {
            out.push(hardline);
          }
        }
        out.push(hardline);
      }
    }

    if (skipNextSignificant) {
      skipNextSignificant = false;
      const start = child.start ?? 0;
      const end = child.end ?? start;
      ctx.tracker.markRangePrinted(ctx.comments, start, end);
      out.push(verbatim(ctx.source.slice(start, end)));
      prevSignificant = child;
      sawLineBreakSincePrev = false;
      continue;
    }

    if (isJsxIgnoreContainer(child, ctx)) {
      skipNextSignificant = true;
    }

    out.push(ctx.printNode(child));
    prevSignificant = child;
    sawLineBreakSincePrev = false;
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
  const leading = ctx.attachments.leading.get(jsxArg);
  const hasLeadingLineBreakComment = Boolean(
    leading?.some((c, idx) => {
      if (c.type === "CommentLine" || c.value.includes("\n")) {
        return true;
      }
      const nextStart = idx + 1 < leading.length ? (leading[idx + 1]!.start ?? 0) : (jsxArg.start ?? 0);
      const cEnd = c.end ?? 0;
      return cEnd < nextStart && ctx.source.slice(cEnd, nextStart).includes("\n");
    })
  );

  if (mode === "always" || hasLeadingLineBreakComment) {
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
          ? withComments(
              node.value,
              formatJsxStringLiteral(
                (node.value.extra as { raw?: string } | undefined)?.raw,
                node.value.value,
                ctx.resolvedQuotes.jsxAttributes
              ),
              ctx
            )
          : ctx.printNode(node.value, node);
      return concat([nameDoc, "=", valDoc]);
    }

    case "JSXSpreadAttribute":
      return concat(["{...", ctx.printNode(node.argument, node), "}"]);

    case "JSXEmptyExpression": {
      const danglingComments = ctx.attachments.dangling.get(node);
      const hasLineBreakDangling =
        danglingComments?.some((c) => c.type === "CommentLine" || c.value.includes("\n")) ?? false;
      const dangling = printDanglingComments(node, ctx, { inline: !hasLineBreakDangling });
      if (dangling.length === 0) {
        return "";
      }
      if (hasLineBreakDangling) {
        return concat([indent([hardline, ...dangling]), hardline]);
      }
      return concat(dangling);
    }

    case "JSXExpressionContainer": {
      const expr = node.expression;
      const exprTrailing = ctx.attachments.trailing.get(expr);
      const hasTrailingLineComment = Boolean(
        exprTrailing?.some((c) => c.type === "CommentLine")
      );
      if (hasTrailingLineComment) {
        return concat(["{", indent([hardline, ctx.printNode(expr, node)]), hardline, "}"]);
      }
      return concat(["{", ctx.printNode(expr, node), "}"]);
    }

    case "JSXSpreadChild":
      return concat(["{...", ctx.printNode(node.expression, node), "}"]);

    case "JSXText": {
      const rawText = (node.extra as { raw?: string } | undefined)?.raw ?? node.value;
      if (/^[\t \r\n]*$/.test(rawText)) {
        return /[\r\n]/.test(rawText) ? "" : rawText;
      }
      if (!/[\r\n]/.test(rawText)) {
        return rawText;
      }
      // Multi-line text: strip line-indentation whitespace while preserving inline boundary spaces next to same-line siblings
      const rawLines = rawText.replace(/\r\n/g, "\n").split("\n");
      const lastIdx = rawLines.length - 1;
      const lines = rawLines
        .map((l, idx) => {
          if (idx === 0) {
            return l.trimEnd();
          }
          if (idx === lastIdx) {
            return l.trimStart();
          }
          return l.trim();
        })
        .filter((l) => l.length > 0);
      return join(hardline, lines);
    }

    case "JSXOpeningElement":
      return printJsxOpening(node, ctx);

    case "JSXClosingElement": {
      const dangling = printDanglingComments(node, ctx, { inline: true });
      return dangling.length > 0
        ? concat(["</", printJsxName(node.name, ctx), " ", ...dangling, ">"])
        : concat(["</", printJsxName(node.name, ctx), ">"]);
    }

    case "JSXElement": {
      const openingDoc = withComments(node.openingElement, printJsxOpening(node.openingElement, ctx), ctx);
      if (node.openingElement.selfClosing || !node.closingElement) {
        return openingDoc;
      }
      const closingDangling = printDanglingComments(node.closingElement, ctx, { inline: true });
      const closingCore =
        closingDangling.length > 0
          ? concat(["</", printJsxName(node.closingElement.name, ctx), " ", ...closingDangling, ">"])
          : concat(["</", printJsxName(node.closingElement.name, ctx), ">"]);
      const closingDoc = withComments(node.closingElement, closingCore, ctx);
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

import * as t from "@babel/types";
import {
  concat,
  group,
  hardline,
  hasLineBreakBetween,
  indent,
  join,
  line,
  lineSuffixBoundary,
  softline,
  verbatim,
  type Doc
} from "@the-zone-beautiful/core";
import { printConditionalExpression, tryPrintMethodChain } from "./chains.js";
import {
  printDelimitedList,
  printFunctionParamsDoc,
  printObjectLike,
  printObjectMemberWithKey
} from "./collections.js";
import {
  printDanglingComments,
  statementNeedsSemicolon,
  withComments,
  type JsPrintContext
} from "./context.js";
import { getPrecedence, needsParens } from "./parens.js";
import {
  hasLeadingLineBreakComment,
  printBodyWithBraces,
  printClassLike,
  printStatementSequence
} from "./statements.js";
import { formatJsStringLiteral } from "../quotes.js";

function hasArrowParamParensInSource(
  node: t.ArrowFunctionExpression,
  file: t.File
): boolean {
  const firstParam = node.params[0];
  if (!firstParam || typeof firstParam.start !== "number") {
    return true;
  }
  const tokens = (file as unknown as { tokens?: Array<{ start: number; end: number; type: { label?: string } }> }).tokens ?? [];
  const nodeStart = node.start ?? 0;
  for (let i = tokens.length - 1; i >= 0; i--) {
    const tok = tokens[i]!;
    if (tok.start >= nodeStart && tok.end <= firstParam.start && tok.type.label === "(") {
      return true;
    }
  }
  return false;
}

function canFlattenBinaryLeft(
  left: t.Node,
  parent: t.BinaryExpression | t.LogicalExpression,
  ctx: JsPrintContext
): left is t.BinaryExpression | t.LogicalExpression {
  if (left.type !== parent.type) {
    return false;
  }
  if (parent.type === "BinaryExpression" && parent.operator === "**") {
    return false;
  }
  if (ctx.inForInitializer && left.type === "BinaryExpression" && left.operator === "in") {
    return false;
  }
  if (left.type === "LogicalExpression" && parent.type === "LogicalExpression") {
    if (left.operator !== parent.operator) {
      return false;
    }
  } else if (getPrecedence(left) !== getPrecedence(parent)) {
    return false;
  }
  if (needsParens(left, parent, "left")) {
    return false;
  }
  const leading = ctx.attachments.leading.get(left);
  const trailing = ctx.attachments.trailing.get(left);
  return (!leading || leading.length === 0) && (!trailing || trailing.length === 0);
}

function printBinaryOrLogicalChain(
  root: t.BinaryExpression | t.LogicalExpression,
  ctx: JsPrintContext
): Doc {
  interface ChainLink {
    readonly leftNode: t.Node;
    readonly rightNode: t.Node;
    readonly operator: string;
    readonly parentNode: t.BinaryExpression | t.LogicalExpression;
  }
  const links: ChainLink[] = [];
  let cur: t.BinaryExpression | t.LogicalExpression = root;
  while (canFlattenBinaryLeft(cur.left, cur, ctx)) {
    links.push({
      leftNode: cur.left,
      rightNode: cur.right,
      operator: cur.operator,
      parentNode: cur
    });
    cur = cur.left;
  }
  links.reverse();

  const opPos = ctx.config.operatorPosition;
  const headDoc = ctx.printNode(cur.left, cur, "left");
  const allSteps: Array<{
    op: string;
    prevEnd: number;
    nextNode: t.Node;
    parentNode: t.BinaryExpression | t.LogicalExpression;
  }> = [
    {
      op: cur.operator,
      prevEnd: cur.left.end ?? 0,
      nextNode: cur.right,
      parentNode: cur
    },
    ...links.map((link) => ({
      op: link.operator,
      prevEnd: link.leftNode.end ?? 0,
      nextNode: link.rightNode,
      parentNode: link.parentNode
    }))
  ];

  const tailParts: Doc[] = [];
  for (const step of allSteps) {
    const rightDoc = ctx.printNode(step.nextNode, step.parentNode, "right");
    const hasBreak = hasLineBreakBetween(
      ctx.source,
      step.prevEnd,
      step.nextNode.start ?? step.prevEnd
    );
    if (hasBreak) {
      if (opPos === "end") {
        tailParts.push(" ", step.op, hardline, rightDoc);
      } else {
        tailParts.push(hardline, step.op, " ", rightDoc);
      }
    } else if (opPos === "end") {
      tailParts.push(group([" ", step.op, line, rightDoc]));
    } else {
      tailParts.push(group([line, step.op, " ", rightDoc]));
    }
  }

  return concat([headDoc, indent(tailParts)]);
}

export function printExpressionOrHelper(
  node: t.Node,
  ctx: JsPrintContext,
  file: t.File,
  parent?: t.Node,
  key?: string
): Doc {
  if (
    (node.type === "CallExpression" ||
      node.type === "OptionalCallExpression" ||
      node.type === "MemberExpression" ||
      node.type === "OptionalMemberExpression") &&
    !(
      (parent?.type === "CallExpression" ||
        parent?.type === "OptionalCallExpression" ||
        parent?.type === "MemberExpression" ||
        parent?.type === "OptionalMemberExpression") &&
      (key === "callee" || key === "object") &&
      !needsParens(node, parent, key)
    )
  ) {
    const chainDoc = tryPrintMethodChain(node, ctx, parent, key);
    if (chainDoc !== undefined) {
      return chainDoc;
    }
  }

  if (node.type === "ConditionalExpression") {
    return printConditionalExpression(node, ctx, parent, key);
  }

  const doc = printNodeCore(node, ctx, file, parent);
  if (t.isExpression(node) && needsParens(node, parent, key, ctx.inForInitializer)) {
    return withComments(node, concat(["(", doc, ")"]), ctx);
  }
  return withComments(node, doc, ctx);
}

export function printNodeCore(node: t.Node, ctx: JsPrintContext, file: t.File, parent?: t.Node): Doc {
  switch (node.type) {
    case "Identifier": {
      const parts: Doc[] = [];
      if (node.decorators && node.decorators.length > 0) {
        for (const dec of node.decorators) {
          parts.push(withComments(dec, ["@", ctx.printNode(dec.expression, dec)], ctx), " ");
        }
      }
      parts.push(node.name);
      if (node.optional) parts.push("?");
      if (node.typeAnnotation) parts.push(ctx.printNode(node.typeAnnotation, node));
      return concat(parts);
    }

    case "PrivateName":
      return `#${node.id.name}`;

    case "ThisExpression":
      return "this";

    case "Super":
      return "super";

    case "NullLiteral":
      return "null";

    case "BooleanLiteral":
      return node.value ? "true" : "false";

    case "NumericLiteral":
      return (node.extra as { raw?: string } | undefined)?.raw ?? String(node.value);

    case "BigIntLiteral":
      return (node.extra as { raw?: string } | undefined)?.raw ?? `${node.value}n`;

    case "RegExpLiteral":
      return `/${node.pattern}/${node.flags}`;

    case "StringLiteral":
      return formatJsStringLiteral(
        (node.extra as { raw?: string } | undefined)?.raw,
        node.value,
        ctx.resolvedQuotes.jsStrings
      );

    case "TemplateLiteral": {
      const parts: Doc[] = ["`"];
      for (let i = 0; i < node.quasis.length; i++) {
        const quasi = node.quasis[i]!;
        const raw = quasi.value.raw;
        parts.push(raw.includes("\n") ? verbatim(raw) : raw);
        const expr = node.expressions[i];
        if (expr) {
          parts.push("${", ctx.printNode(expr, node), lineSuffixBoundary, "}");
        }
      }
      parts.push("`");
      return concat(parts);
    }

    case "TaggedTemplateExpression":
      return concat([
        ctx.printNode(node.tag, node, "tag"),
        ctx.attachments.leading.has(node.quasi) ? hardline : "",
        ctx.printNode(node.quasi, node, "quasi")
      ]);

    case "MetaProperty":
      return `${node.meta.name}.${node.property.name}`;

    case "Import":
      return "import";

    case "VariableDeclarator": {
      const parts: Doc[] = [ctx.printNode(node.id, node, "id")];
      if (node.definite) parts.push("!");
      if (node.init) {
        const initDoc = ctx.printNode(node.init, node, "init");
        // A comment before the value moves the value to its own indented line instead of leaving it flush left.
        parts.push(
          hasLeadingLineBreakComment(node.init, ctx) ? concat([" =", indent(concat([hardline, initDoc]))]) : concat([" = ", initDoc])
        );
      }
      return concat(parts);
    }

    case "BinaryExpression":
    case "LogicalExpression":
      return printBinaryOrLogicalChain(node, ctx);

    case "AssignmentExpression":
      return concat([
        ctx.printNode(node.left, node, "left"),
        " ",
        node.operator,
        " ",
        ctx.printNode(node.right, node, "right")
      ]);

    case "AssignmentPattern":
      return concat([
        ctx.printNode(node.left, node, "left"),
        " = ",
        ctx.printNode(node.right, node, "right")
      ]);

    case "RestElement":
      return concat([
        "...",
        ctx.printNode(node.argument, node, "argument"),
        node.typeAnnotation ? ctx.printNode(node.typeAnnotation, node) : ""
      ]);

    case "SpreadElement":
      return concat(["...", ctx.printNode(node.argument, node, "argument")]);

    case "UnaryExpression": {
      const needsSpace =
        node.operator === "typeof" || node.operator === "void" || node.operator === "delete";
      return concat([
        node.operator,
        needsSpace ? " " : "",
        ctx.printNode(node.argument, node, "argument")
      ]);
    }

    case "UpdateExpression":
      return node.prefix
        ? concat([node.operator, ctx.printNode(node.argument, node, "argument")])
        : concat([ctx.printNode(node.argument, node, "argument"), node.operator]);

    case "AwaitExpression":
      return concat(["await ", ctx.printNode(node.argument, node, "argument")]);

    case "YieldExpression": {
      if (!node.argument) {
        return node.delegate ? "yield*" : "yield";
      }
      const argDoc = ctx.printNode(node.argument, node, "argument");
      const leading = ctx.attachments.leading.get(node.argument);
      const hasBreakLeading = Boolean(
        leading?.some((c, idx) => {
          if (c.type === "CommentLine" || c.value.includes("\n")) {
            return true;
          }
          const nextStart =
            idx + 1 < leading.length ? (leading[idx + 1]!.start ?? 0) : (node.argument!.start ?? 0);
          const cEnd = c.end ?? 0;
          return cEnd < nextStart && ctx.source.slice(cEnd, nextStart).includes("\n");
        })
      );
      if (hasBreakLeading) {
        return concat([node.delegate ? "yield* (" : "yield (", indent([hardline, argDoc]), hardline, ")"]);
      }
      return concat([node.delegate ? "yield* " : "yield ", argDoc]);
    }

    case "SequenceExpression":
      return join(", ", node.expressions.map((e) => ctx.printNode(e, node)));

    case "ConditionalExpression":
      return group([
        ctx.printNode(node.test, node, "test"),
        " ? ",
        ctx.printNode(node.consequent, node, "consequent"),
        " : ",
        ctx.printNode(node.alternate, node, "alternate")
      ]);

    case "MemberExpression":
    case "OptionalMemberExpression": {
      const opt = node.type === "OptionalMemberExpression" && node.optional ? "?." : "";
      const obj = ctx.printNode(node.object, node, "object");
      const prop = ctx.printNode(node.property, node, "property");
      if (node.computed) {
        return concat([obj, opt, "[", prop, "]"]);
      }
      return concat([obj, opt || ".", prop]);
    }

    case "CallExpression":
    case "OptionalCallExpression": {
      const opt = node.type === "OptionalCallExpression" && node.optional ? "?." : "";
      const typeArgs = node.typeParameters ? ctx.printNode(node.typeParameters, node) : "";
      const openSearchFrom = node.typeParameters?.end ?? node.callee.end ?? 0;
      const openParenIdx = ctx.source.indexOf("(", openSearchFrom);
      const argsDoc = printDelimitedList(
        {
          items: node.arguments,
          openDelim: "(",
          closeDelim: ")",
          openEndOffset: openParenIdx >= 0 ? openParenIdx + 1 : openSearchFrom + 1,
          closeStartOffset: (node.end ?? 1) - 1,
          mode: ctx.config.lineBreaks.callArgs,
          bracketSpacing: false,
          trailingCommaCategory: "all",
          hugArgs: true,
          containerNode: node,
          printItem: (a) => ctx.printNode(a, node)
        },
        ctx
      );
      return concat([ctx.printNode(node.callee, node, "callee"), opt, typeArgs, argsDoc]);
    }

    case "NewExpression": {
      const typeArgs = node.typeParameters ? ctx.printNode(node.typeParameters, node) : "";
      const openSearchFrom = node.typeParameters?.end ?? node.callee.end ?? 0;
      const openParenIdx = ctx.source.indexOf("(", openSearchFrom);
      const argsDoc = printDelimitedList(
        {
          items: node.arguments,
          openDelim: "(",
          closeDelim: ")",
          openEndOffset: openParenIdx >= 0 ? openParenIdx + 1 : openSearchFrom + 1,
          closeStartOffset: (node.end ?? 1) - 1,
          mode: ctx.config.lineBreaks.callArgs,
          bracketSpacing: false,
          trailingCommaCategory: "all",
          hugArgs: true,
          containerNode: node,
          printItem: (a) => ctx.printNode(a, node)
        },
        ctx
      );
      return concat(["new ", ctx.printNode(node.callee, node, "callee"), typeArgs, argsDoc]);
    }

    case "ArrowFunctionExpression": {
      const prefix = node.async ? "async " : "";
      const typeParams = node.typeParameters ? ctx.printNode(node.typeParameters, node) : "";
      const firstParam = node.params[0];
      const canOmitParens =
        node.params.length === 1 &&
        firstParam?.type === "Identifier" &&
        !firstParam.typeAnnotation &&
        !firstParam.optional &&
        !ctx.attachments.leading.get(firstParam)?.length &&
        !ctx.attachments.trailing.get(firstParam)?.length &&
        !node.returnType &&
        !node.typeParameters;

      let useParens = true;
      if (canOmitParens) {
        if (ctx.config.arrowParens === "avoid") {
          useParens = false;
        } else if (ctx.config.arrowParens === "preserve") {
          useParens = hasArrowParamParensInSource(node, file);
        }
      }

      const paramSearchStart = node.typeParameters?.end ?? node.start ?? 0;
      const openParenIdx = ctx.source.indexOf("(", paramSearchStart);
      const arrowSearchLimit = node.returnType?.start ?? node.body.start ?? node.end ?? 0;
      const arrowIdx = ctx.source.lastIndexOf("=>", arrowSearchLimit);
      const closeLimit = arrowIdx >= 0 ? arrowIdx : arrowSearchLimit;
      const closeParenIdx = ctx.source.lastIndexOf(")", closeLimit - 1);
      const lastParamEnd = node.params[node.params.length - 1]?.end ?? (openParenIdx >= 0 ? openParenIdx + 1 : paramSearchStart);

      const paramDoc = useParens
        ? printDelimitedList(
            {
              items: node.params,
              openDelim: "(",
              closeDelim: ")",
              openEndOffset: openParenIdx >= 0 ? openParenIdx + 1 : paramSearchStart + 1,
              closeStartOffset: closeParenIdx >= lastParamEnd ? closeParenIdx : closeLimit,
              mode: ctx.config.lineBreaks.functionParams,
              bracketSpacing: false,
              trailingCommaCategory: "all",
              containerNode: node,
              printItem: (p) => ctx.printNode(p, node)
            },
            ctx
          )
        : ctx.printNode(node.params[0]!, node);

      const retType = node.returnType ? ctx.printNode(node.returnType, node) : "";
      const bodyDoc =
        node.body.type === "BlockStatement"
          ? [" =>", printBodyWithBraces(node.body, ctx)]
          : [" => ", ctx.printNode(node.body, node, "body")];
      return concat([prefix, typeParams, paramDoc, retType, ...bodyDoc]);
    }

    case "FunctionExpression": {
      const parts: Doc[] = [];
      if (node.async) parts.push("async ");
      parts.push("function");
      if (node.generator) parts.push("*");
      if (node.id) parts.push(" ", ctx.printNode(node.id, node));
      if (node.typeParameters) parts.push(ctx.printNode(node.typeParameters, node));
      parts.push(printFunctionParamsDoc(node.params, ctx, node));
      if (node.returnType) parts.push(ctx.printNode(node.returnType, node));
      parts.push(printBodyWithBraces(node.body, ctx));
      return concat(parts);
    }

    case "StaticBlock": {
      const innerParts = printStatementSequence(node.body, ctx, {
        containerStartLine: node.loc?.start.line,
        containerEndLine: node.loc?.end.line,
        containerStartOffset: node.start,
        containerEndOffset: node.end
      });
      const dangling = printDanglingComments(node, ctx);
      if (dangling.length > 0) {
        if (innerParts.length > 0) innerParts.push(hardline);
        innerParts.push(...dangling);
      }
      const openSep: Doc = ctx.config.placeOpenBraceOnNewLine ? hardline : " ";
      const blockDoc: Doc =
        innerParts.length === 0
          ? "{}"
          : concat(["{", indent([hardline, ...innerParts]), hardline, "}"]);
      return concat(["static", openSep, blockDoc]);
    }

    case "ClassExpression":
      return printClassLike(node, ctx);

    case "ClassMethod":
    case "ClassPrivateMethod":
    case "TSDeclareMethod": {
      const parts: Doc[] = [];
      if (node.decorators && node.decorators.length > 0) {
        for (const dec of node.decorators) {
          parts.push(withComments(dec, ["@", ctx.printNode(dec.expression, dec)], ctx), hardline);
        }
      }
      const accessibility = node.accessibility ?? ("access" in node ? node.access : undefined);
      if (accessibility) parts.push(`${accessibility} `);
      if (node.static) parts.push("static ");
      if (node.abstract) parts.push("abstract ");
      if (node.override) parts.push("override ");
      if (node.async) parts.push("async ");
      if (node.kind === "get" || node.kind === "set") parts.push(node.kind, " ");
      if (node.generator) parts.push("*");
      parts.push(
        node.computed
          ? ["[", ctx.printNode(node.key, node), "]"]
          : ctx.printNode(node.key, node)
      );
      if (node.optional) parts.push("?");
      if (node.typeParameters) parts.push(ctx.printNode(node.typeParameters, node));
      parts.push(
        printFunctionParamsDoc(node.params, ctx, node),
        node.returnType ? ctx.printNode(node.returnType, node) : "",
        node.type === "TSDeclareMethod"
          ? (statementNeedsSemicolon(node, ctx) ? ";" : "")
          : printBodyWithBraces(node.body, ctx)
      );
      return concat(parts);
    }

    case "ClassProperty":
    case "ClassPrivateProperty":
    case "ClassAccessorProperty": {
      const semi = statementNeedsSemicolon(node, ctx) ? ";" : "";
      const parts: Doc[] = [];
      if (node.decorators && node.decorators.length > 0) {
        for (const dec of node.decorators) {
          parts.push(withComments(dec, ["@", ctx.printNode(dec.expression, dec)], ctx), hardline);
        }
      }
      if (node.declare) parts.push("declare ");
      if ("accessibility" in node && node.accessibility) parts.push(`${node.accessibility} `);
      if (node.static) parts.push("static ");
      if ("abstract" in node && node.abstract) parts.push("abstract ");
      if ("override" in node && node.override) parts.push("override ");
      if (node.readonly) parts.push("readonly ");
      if (node.type === "ClassAccessorProperty") parts.push("accessor ");
      const isComputed = "computed" in node && node.computed;
      parts.push(
        isComputed
          ? ["[", ctx.printNode(node.key, node), "]"]
          : ctx.printNode(node.key, node)
      );
      if (node.optional) parts.push("?");
      if (node.definite) parts.push("!");
      if (node.typeAnnotation) parts.push(ctx.printNode(node.typeAnnotation, node));
      if (node.value) parts.push(" = ", ctx.printNode(node.value, node));
      parts.push(semi);
      return concat(parts);
    }

    case "ArrayExpression":
    case "ArrayPattern": {
      const openEnd = (node.start ?? 0) + 1;
      let closeStart = (node.end ?? 1) - 1;
      if (node.type === "ArrayPattern") {
        const limit = node.typeAnnotation?.start ?? node.end ?? 1;
        const foundClose = ctx.source.lastIndexOf("]", limit - 1);
        if (foundClose >= openEnd) {
          closeStart = foundClose;
        }
      }
      const listDoc = printDelimitedList<t.Node>(
        {
          items: node.elements,
          openDelim: "[",
          closeDelim: "]",
          openEndOffset: openEnd,
          closeStartOffset: closeStart,
          mode: ctx.config.lineBreaks.arrayLiteral,
          bracketSpacing: false,
          trailingCommaCategory: "es5",
          containerNode: node,
          canHaveTrailingComma: (el) => el.type !== "RestElement",
          printItem: (el) => ctx.printNode(el, node)
        },
        ctx
      );
      if (node.type === "ArrayPattern") {
        const decs =
          node.decorators && node.decorators.length > 0
            ? node.decorators.map((dec) =>
                concat([withComments(dec, ["@", ctx.printNode(dec.expression, dec)], ctx), " "])
              )
            : [];
        return concat([
          ...decs,
          listDoc,
          node.optional ? "?" : "",
          node.typeAnnotation ? ctx.printNode(node.typeAnnotation, node) : ""
        ]);
      }
      return listDoc;
    }

    case "ObjectExpression":
      return printObjectLike(node, ctx);

    case "ObjectPattern": {
      const decs =
        node.decorators && node.decorators.length > 0
          ? node.decorators.map((dec) =>
              concat([withComments(dec, ["@", ctx.printNode(dec.expression, dec)], ctx), " "])
            )
          : [];
      return concat([
        ...decs,
        printObjectLike(node, ctx),
        node.optional ? "?" : "",
        node.typeAnnotation ? ctx.printNode(node.typeAnnotation, node) : ""
      ]);
    }

    case "ObjectProperty":
    case "ObjectMethod": {
      const parentObj =
        parent?.type === "ObjectExpression" ? (parent as t.ObjectExpression) : undefined;
      const memberDoc = printObjectMemberWithKey(
        node,
        parentObj?.properties ?? [],
        parentObj !== undefined,
        "",
        "none",
        ctx
      );
      if (memberDoc !== undefined) {
        return memberDoc;
      }
      return "";
    }

    default:
      if (typeof node.start === "number" && typeof node.end === "number") {
        // Fallback preserves any exotic/unhandled AST slice verbatim
        ctx.tracker.markRangePrinted(ctx.comments, node.start, node.end);
        return verbatim(ctx.source.slice(node.start, node.end));
      }
      return "";
  }
}

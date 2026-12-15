import * as t from "@babel/types";
import {
  concat,
  group,
  hardline,
  indent,
  join,
  line,
  softline,
  verbatim,
  type Doc
} from "@the-zone-beautiful/core";
import { printConditionalExpression, tryPrintMethodChain } from "./chains.js";
import { printDelimitedList, printObjectLike } from "./collections.js";
import {
  formatStringLiteral,
  printDanglingComments,
  statementNeedsSemicolon,
  withComments,
  type JsPrintContext
} from "./context.js";
import { needsParens } from "./parens.js";
import { printBlockOpen, printClassLike } from "./statements.js";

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
      (key === "callee" || key === "object")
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

  const doc = printNodeCore(node, ctx, file);
  if (t.isExpression(node) && needsParens(node, parent, key)) {
    return withComments(node, concat(["(", doc, ")"]), ctx);
  }
  return withComments(node, doc, ctx);
}

function printNodeCore(node: t.Node, ctx: JsPrintContext, file: t.File): Doc {
  switch (node.type) {
    case "Identifier": {
      const parts: Doc[] = [node.name];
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
      return formatStringLiteral(
        (node.extra as { raw?: string } | undefined)?.raw,
        node.value,
        ctx.config.quotes
      );

    case "TemplateLiteral": {
      const parts: Doc[] = ["`"];
      for (let i = 0; i < node.quasis.length; i++) {
        const quasi = node.quasis[i]!;
        const raw = quasi.value.raw;
        parts.push(raw.includes("\n") ? verbatim(raw) : raw);
        const expr = node.expressions[i];
        if (expr) {
          parts.push("${", ctx.printNode(expr, node), "}");
        }
      }
      parts.push("`");
      return concat(parts);
    }

    case "TaggedTemplateExpression":
      return concat([ctx.printNode(node.tag, node, "tag"), ctx.printNode(node.quasi, node, "quasi")]);

    case "MetaProperty":
      return `${node.meta.name}.${node.property.name}`;

    case "Import":
      return "import";

    case "VariableDeclarator": {
      const parts: Doc[] = [ctx.printNode(node.id, node, "id")];
      if (node.definite) parts.push("!");
      if (node.init) {
        parts.push(" = ", ctx.printNode(node.init, node, "init"));
      }
      return concat(parts);
    }

    case "BinaryExpression":
    case "LogicalExpression":
      return concat([
        ctx.printNode(node.left, node, "left"),
        " ",
        node.operator,
        " ",
        ctx.printNode(node.right, node, "right")
      ]);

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

    case "YieldExpression":
      return node.argument
        ? concat([node.delegate ? "yield* " : "yield ", ctx.printNode(node.argument, node, "argument")])
        : node.delegate
          ? "yield*"
          : "yield";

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
      const argsDoc = printDelimitedList(
        {
          items: node.arguments,
          openDelim: "(",
          closeDelim: ")",
          openEndOffset: (node.typeParameters?.end ?? node.callee.end ?? 0) + 1,
          closeStartOffset: (node.end ?? 1) - 1,
          mode: ctx.config.lineBreaks.callArgs,
          bracketSpacing: false,
          trailingCommaCategory: "all",
          containerNode: node,
          printItem: (a) => ctx.printNode(a, node)
        },
        ctx
      );
      return concat([ctx.printNode(node.callee, node, "callee"), opt, typeArgs, argsDoc]);
    }

    case "NewExpression": {
      const typeArgs = node.typeParameters ? ctx.printNode(node.typeParameters, node) : "";
      const argsDoc = printDelimitedList(
        {
          items: node.arguments,
          openDelim: "(",
          closeDelim: ")",
          openEndOffset: (node.typeParameters?.end ?? node.callee.end ?? 0) + 1,
          closeStartOffset: (node.end ?? 1) - 1,
          mode: ctx.config.lineBreaks.callArgs,
          bracketSpacing: false,
          trailingCommaCategory: "all",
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
      const canOmitParens =
        node.params.length === 1 &&
        node.params[0]!.type === "Identifier" &&
        !node.params[0]!.typeAnnotation &&
        !node.params[0]!.optional &&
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

      const paramDoc = useParens
        ? printDelimitedList(
            {
              items: node.params,
              openDelim: "(",
              closeDelim: ")",
              openEndOffset: (node.typeParameters?.end ?? node.start ?? 0) + 1,
              closeStartOffset: node.returnType?.start ?? node.body.start ?? (node.end ?? 0),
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
      return concat([
        prefix,
        typeParams,
        paramDoc,
        retType,
        " => ",
        ctx.printNode(node.body, node, "body")
      ]);
    }

    case "FunctionExpression": {
      const parts: Doc[] = [];
      if (node.async) parts.push("async ");
      parts.push("function");
      if (node.generator) parts.push("*");
      if (node.id) parts.push(" ", node.id.name);
      if (node.typeParameters) parts.push(ctx.printNode(node.typeParameters, node));
      parts.push("(", join(", ", node.params.map((p) => ctx.printNode(p, node))), ")");
      if (node.returnType) parts.push(ctx.printNode(node.returnType, node));
      parts.push(printBlockOpen(ctx), "}");
      if (node.body.body.length > 0 || (ctx.attachments.dangling.get(node.body)?.length ?? 0) > 0) {
        parts.pop();
        parts.push(
          indent([hardline, ctx.printNode(node.body, node)]),
          hardline,
          "}"
        );
      }
      return concat(parts);
    }

    case "ClassExpression":
      return printClassLike(node, ctx);

    case "ClassMethod": {
      const parts: Doc[] = [];
      if (node.static) parts.push("static ");
      if (node.async) parts.push("async ");
      if (node.kind === "get" || node.kind === "set") parts.push(node.kind, " ");
      if (node.generator) parts.push("*");
      parts.push(
        node.computed
          ? ["[", ctx.printNode(node.key, node), "]"]
          : ctx.printNode(node.key, node),
        "(",
        join(", ", node.params.map((p) => ctx.printNode(p, node))),
        ")",
        node.returnType ? ctx.printNode(node.returnType, node) : "",
        " ",
        ctx.printNode(node.body, node)
      );
      return concat(parts);
    }

    case "ClassProperty": {
      const semi = statementNeedsSemicolon(node, ctx) ? ";" : "";
      const parts: Doc[] = [];
      if (node.static) parts.push("static ");
      if (node.readonly) parts.push("readonly ");
      parts.push(
        node.computed
          ? ["[", ctx.printNode(node.key, node), "]"]
          : ctx.printNode(node.key, node)
      );
      if (node.typeAnnotation) parts.push(ctx.printNode(node.typeAnnotation, node));
      if (node.value) parts.push(" = ", ctx.printNode(node.value, node));
      parts.push(semi);
      return concat(parts);
    }

    case "ArrayExpression":
    case "ArrayPattern":
      return printDelimitedList<t.Node>(
        {
          items: node.elements,
          openDelim: "[",
          closeDelim: "]",
          openEndOffset: (node.start ?? 0) + 1,
          closeStartOffset: (node.end ?? 1) - 1,
          mode: ctx.config.lineBreaks.arrayLiteral,
          bracketSpacing: false,
          trailingCommaCategory: "es5",
          containerNode: node,
          canHaveTrailingComma: (el) => el.type !== "RestElement",
          printItem: (el) => ctx.printNode(el, node)
        },
        ctx
      );

    case "ObjectExpression":
    case "ObjectPattern":
      return printObjectLike(node, ctx);

    case "ObjectProperty": {
      if (node.shorthand && !node.computed && node.key.type === "Identifier" && node.value.type === "Identifier" && node.key.name === node.value.name) {
        return node.key.name;
      }
      if (node.shorthand && node.value.type === "AssignmentPattern") {
        return ctx.printNode(node.value, node);
      }
      const keyDoc = node.computed
        ? concat(["[", ctx.printNode(node.key, node), "]"])
        : ctx.printNode(node.key, node);
      return concat([keyDoc, ": ", ctx.printNode(node.value, node)]);
    }

    case "ObjectMethod": {
      const parts: Doc[] = [];
      if (node.async) parts.push("async ");
      if (node.kind === "get" || node.kind === "set") parts.push(node.kind, " ");
      if (node.generator) parts.push("*");
      parts.push(
        node.computed ? ["[", ctx.printNode(node.key, node), "]"] : ctx.printNode(node.key, node),
        "(",
        join(", ", node.params.map((p) => ctx.printNode(p, node))),
        ") ",
        ctx.printNode(node.body, node)
      );
      return concat(parts);
    }

    default:
      if (typeof node.start === "number" && typeof node.end === "number") {
        // Fallback preserves any exotic/unhandled AST slice verbatim
        return verbatim(ctx.source.slice(node.start, node.end));
      }
      return "";
  }
}

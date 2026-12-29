import * as t from "@babel/types";
import {
  concat,
  group,
  hardline,
  hasLineBreakBetween,
  indent,
  ifBreak,
  join,
  line,
  softline,
  verbatim,
  type Doc
} from "@the-zone-beautiful/core";
import {
  printDanglingComments,
  statementNeedsSemicolon,
  withComments,
  type JsPrintContext
} from "./context.js";
import { hasTrailingCommaInSource, printDelimitedList } from "./collections.js";
import { printBlockOpen, printStatementSequence } from "./statements.js";
import { formatJsStringLiteral } from "../quotes.js";

function printTsTypeMembers(
  members: readonly t.TSTypeElement[],
  containerNode: t.Node,
  hasSourceBreak: boolean,
  ctx: JsPrintContext
): Doc {
  const danglingComments = ctx.attachments.dangling.get(containerNode);
  const hasLineBreakDangling =
    danglingComments?.some((c) => c.type === "CommentLine" || c.value.includes("\n")) ?? false;

  if (members.length === 0) {
    const dangling = printDanglingComments(containerNode, ctx, { inline: !hasLineBreakDangling });
    if (dangling.length === 0) {
      return "{}";
    }
    if (hasLineBreakDangling) {
      return concat(["{", indent([hardline, ...dangling]), hardline, "}"]);
    }
    return concat(["{ ", ...dangling, " }"]);
  }

  const dangling = printDanglingComments(containerNode, ctx);
  const pad = ctx.config.bracketSpacing ? " " : "";
  const isMultiLine = hasSourceBreak || members.length > 3 || dangling.length > 0;

  if (isMultiLine) {
    const lines: Doc[] = [];
    for (let i = 0; i < members.length; i++) {
      const m = members[i]!;
      if (i > 0) {
        const prev = members[i - 1]!;
        const prevEndLine =
          ctx.attachments.trailing.get(prev)?.at(-1)?.loc?.end.line ?? prev.loc?.end.line ?? 0;
        const currStartLine =
          ctx.attachments.leading.get(m)?.[0]?.loc?.start.line ?? m.loc?.start.line ?? prevEndLine + 1;
        lines.push(hardline);
        const gap = currStartLine - prevEndLine;
        if (gap > 1) {
          const extra = Math.min(gap - 1, ctx.config.maxBlankLines);
          for (let b = 0; b < extra; b++) {
            lines.push(hardline);
          }
        }
      }
      lines.push(ctx.printNode(m, containerNode));
    }
    if (dangling.length > 0) {
      lines.push(hardline, ...dangling);
    }
    return concat([
      "{",
      indent([hardline, ...lines]),
      hardline,
      "}"
    ]);
  }

  // Single-line multiple members require semicolon/comma separator even when semicolons === "remove"
  const needSeparatorForSingleLine = members.length > 1;
  const memberDocs = members.map((m, idx) => {
    const base = printTypeElementCore(m, ctx, needSeparatorForSingleLine && idx < members.length - 1);
    return withComments(m, base, ctx);
  });

  const edge = ctx.config.bracketSpacing ? line : softline;
  return group(["{", indent([edge, join(line, memberDocs)]), edge, "}"]);
}

function printTypeElementCore(
  el: t.TSTypeElement,
  ctx: JsPrintContext,
  forceTrailingSemi = false
): Doc {
  // A forced separator is only needed while the members share a line.
  const semi: Doc = statementNeedsSemicolon(el as unknown as t.TSPropertySignature, ctx)
    ? ";"
    : forceTrailingSemi
      ? ifBreak("", ";")
      : "";

  switch (el.type) {
    case "TSPropertySignature": {
      const parts: Doc[] = [];
      if (el.readonly) parts.push("readonly ");
      parts.push(
        el.computed ? ["[", ctx.printNode(el.key, el), "]"] : ctx.printNode(el.key, el)
      );
      if (el.optional) parts.push("?");
      if (el.typeAnnotation) parts.push(ctx.printNode(el.typeAnnotation, el));
      parts.push(semi);
      return concat(parts);
    }

    case "TSMethodSignature": {
      const parts: Doc[] = [];
      if (el.kind === "get" || el.kind === "set") {
        parts.push(el.kind, " ");
      }
      parts.push(
        el.computed ? ["[", ctx.printNode(el.key, el), "]"] : ctx.printNode(el.key, el)
      );
      if (el.optional) parts.push("?");
      if (el.typeParameters) parts.push(ctx.printNode(el.typeParameters, el));
      parts.push("(", join(", ", el.parameters.map((p) => ctx.printNode(p, el))), ")");
      if (el.typeAnnotation) parts.push(ctx.printNode(el.typeAnnotation, el));
      parts.push(semi);
      return concat(parts);
    }

    case "TSIndexSignature":
      return concat([
        el.readonly ? "readonly " : "",
        "[",
        join(", ", el.parameters.map((p) => ctx.printNode(p, el))),
        "]",
        el.typeAnnotation ? ctx.printNode(el.typeAnnotation, el) : "",
        semi
      ]);

    case "TSCallSignatureDeclaration":
      return concat([
        el.typeParameters ? ctx.printNode(el.typeParameters, el) : "",
        "(",
        join(", ", el.parameters.map((p) => ctx.printNode(p, el))),
        ")",
        el.typeAnnotation ? ctx.printNode(el.typeAnnotation, el) : "",
        semi
      ]);

    case "TSConstructSignatureDeclaration":
      return concat([
        "new ",
        el.typeParameters ? ctx.printNode(el.typeParameters, el) : "",
        "(",
        join(", ", el.parameters.map((p) => ctx.printNode(p, el))),
        ")",
        el.typeAnnotation ? ctx.printNode(el.typeAnnotation, el) : "",
        semi
      ]);

    default:
      return ctx.printNode(el);
  }
}

/** Prints `<A, B>`; breaks one entry per line when a line comment is attached, so `//` never swallows the rest. */
function printTypeParamList(
  params: readonly t.Node[],
  parent: t.Node,
  ctx: JsPrintContext,
  tail: string
): Doc {
  const hasLineComment = params.some(
    (p) =>
      ctx.attachments.trailing.get(p)?.some((c) => c.type === "CommentLine") ||
      ctx.attachments.leading.get(p)?.some((c) => c.type === "CommentLine")
  );
  const printed = params.map((p) => ctx.printNode(p, parent));
  if (!hasLineComment) {
    return concat(["<", join(", ", printed), tail, ">"]);
  }
  return concat(["<", indent(concat([hardline, join(concat([",", hardline]), printed)])), hardline, ">"]);
}

export function printTypeScriptNode(
  node: t.Node,
  ctx: JsPrintContext,
  parent?: t.Node
): Doc | undefined {

  switch (node.type) {
    case "TSStringKeyword":
      return "string";
    case "TSNumberKeyword":
      return "number";
    case "TSBooleanKeyword":
      return "boolean";
    case "TSAnyKeyword":
      return "any";
    case "TSUnknownKeyword":
      return "unknown";
    case "TSVoidKeyword":
      return "void";
    case "TSNeverKeyword":
      return "never";
    case "TSNullKeyword":
      return "null";
    case "TSUndefinedKeyword":
      return "undefined";
    case "TSObjectKeyword":
      return "object";
    case "TSSymbolKeyword":
      return "symbol";
    case "TSBigIntKeyword":
      return "bigint";
    case "TSThisType":
      return "this";

    case "TSTypeAnnotation":
      return concat([": ", ctx.printNode(node.typeAnnotation, node)]);

    case "TSTypeParameter": {
      const parts: Doc[] = [];
      if (node.const) parts.push("const ");
      if (node.in) parts.push("in ");
      if (node.out) parts.push("out ");
      parts.push(node.name);
      if (node.constraint) parts.push(" extends ", ctx.printNode(node.constraint, node));
      if (node.default) parts.push(" = ", ctx.printNode(node.default, node));
      return concat(parts);
    }

    case "TSTypeParameterDeclaration": {
      const needsTsxArrowComma =
        ctx.languageId === "typescriptreact" &&
        parent?.type === "ArrowFunctionExpression" &&
        node.params.length === 1 &&
        !node.params[0]!.constraint &&
        !node.params[0]!.default;
      return printTypeParamList(node.params, node, ctx, needsTsxArrowComma ? "," : "");
    }

    case "TSTypeParameterInstantiation":
      return printTypeParamList(node.params, node, ctx, "");

    case "TSQualifiedName":
      return concat([ctx.printNode(node.left, node), ".", node.right.name]);

    case "TSTypeReference":
      return concat([
        ctx.printNode(node.typeName, node),
        node.typeParameters ? ctx.printNode(node.typeParameters, node) : ""
      ]);

    case "TSLiteralType":
      return ctx.printNode(node.literal, node);

    case "TSArrayType":
      return concat([ctx.printNode(node.elementType, node, "elementType"), "[]"]);

    case "TSUnionType": {
      if (node.types.length === 0) {
        return "";
      }
      if (node.types.length === 1) {
        return ctx.printNode(node.types[0]!, node);
      }
      const hasBreak = hasLineBreakBetween(
        ctx.source,
        node.types[0]!.end ?? 0,
        node.types[node.types.length - 1]!.start ?? 0
      );
      const sep = hasBreak ? hardline : line;
      const head = ctx.printNode(node.types[0]!, node);
      const tail = node.types.slice(1).map((m) => [sep, "| ", ctx.printNode(m, node)]);
      return group([head, indent(tail)], { shouldBreak: hasBreak });
    }

    case "TSIntersectionType": {
      if (node.types.length === 0) {
        return "";
      }
      if (node.types.length === 1) {
        return ctx.printNode(node.types[0]!, node);
      }
      const hasBreak = hasLineBreakBetween(
        ctx.source,
        node.types[0]!.end ?? 0,
        node.types[node.types.length - 1]!.start ?? 0
      );
      const sep = hasBreak ? hardline : line;
      const head = ctx.printNode(node.types[0]!, node);
      const tail = node.types.slice(1).map((m) => [sep, "& ", ctx.printNode(m, node)]);
      return group([head, indent(tail)], { shouldBreak: hasBreak });
    }

    case "TSTupleType":
      return printDelimitedList(
        {
          items: node.elementTypes,
          openDelim: "[",
          closeDelim: "]",
          openEndOffset: (node.start ?? 0) + 1,
          closeStartOffset: (node.end ?? 1) - 1,
          mode: ctx.config.lineBreaks.arrayLiteral,
          bracketSpacing: false,
          trailingCommaCategory: "all",
          containerNode: node,
          printItem: (e) => ctx.printNode(e, node)
        },
        ctx
      );

    case "TSNamedTupleMember":
      return concat([
        ctx.printNode(node.label, node),
        node.optional ? "?" : "",
        ": ",
        ctx.printNode(node.elementType, node)
      ]);

    case "TSFunctionType":
    case "TSConstructorType":
      return concat([
        node.type === "TSConstructorType" ? (node.abstract ? "abstract new " : "new ") : "",
        node.typeParameters ? ctx.printNode(node.typeParameters, node) : "",
        "(",
        join(", ", node.parameters.map((p) => ctx.printNode(p, node))),
        ") => ",
        node.typeAnnotation ? ctx.printNode(node.typeAnnotation.typeAnnotation, node) : "void"
      ]);

    case "TSIndexedAccessType":
      return concat([ctx.printNode(node.objectType, node, "objectType"), "[", ctx.printNode(node.indexType, node, "indexType"), "]"]);

    case "TSConditionalType": {
      const checkDoc = ctx.printNode(node.checkType, node, "checkType");
      const extendsDoc = ctx.printNode(node.extendsType, node, "extendsType");
      const trueDoc = ctx.printNode(node.trueType, node, "trueType");
      const falseDoc = ctx.printNode(node.falseType, node, "falseType");
      // Keep the layout the author chose: a break between the parts, or a line comment on any of them, expands it.
      const parts = [node.checkType, node.extendsType, node.trueType, node.falseType];
      const hasLineComment = parts.some(
        (p) =>
          ctx.attachments.leading.get(p)?.some((c) => c.type === "CommentLine") ||
          ctx.attachments.trailing.get(p)?.some((c) => c.type === "CommentLine")
      );
      const sourceBroken = parts.some(
        (p, i) => i > 0 && hasLineBreakBetween(ctx.source, parts[i - 1]!.end ?? 0, p.start ?? 0)
      );
      if (hasLineComment || sourceBroken) {
        return concat([
          checkDoc,
          " extends ",
          extendsDoc,
          indent(concat([hardline, "? ", trueDoc, hardline, ": ", falseDoc]))
        ]);
      }
      return concat([checkDoc, " extends ", extendsDoc, " ? ", trueDoc, " : ", falseDoc]);
    }

    case "TSTypeOperator":
      return concat([node.operator, " ", ctx.printNode(node.typeAnnotation, node, "typeAnnotation")]);

    case "TSParenthesizedType":
      return concat(["(", ctx.printNode(node.typeAnnotation, node), ")"]);

    case "TSParameterProperty": {
      const parts: Doc[] = [];
      if (node.decorators && node.decorators.length > 0) {
        for (const dec of node.decorators) {
          parts.push(withComments(dec, ["@", ctx.printNode(dec.expression, dec)], ctx), " ");
        }
      }
      if (node.accessibility) parts.push(`${node.accessibility} `);
      if (node.override) parts.push("override ");
      if (node.readonly) parts.push("readonly ");
      parts.push(ctx.printNode(node.parameter, node));
      return concat(parts);
    }

    case "TSAsExpression":
      return concat([ctx.printNode(node.expression, node, "expression"), " as ", ctx.printNode(node.typeAnnotation, node)]);

    case "TSSatisfiesExpression":
      return concat([ctx.printNode(node.expression, node, "expression"), " satisfies ", ctx.printNode(node.typeAnnotation, node)]);

    case "TSTypeAssertion":
      return concat(["<", ctx.printNode(node.typeAnnotation, node), ">", ctx.printNode(node.expression, node, "expression")]);

    case "TSNonNullExpression":
      return concat([ctx.printNode(node.expression, node, "expression"), "!"]);

    case "TSInstantiationExpression":
      return concat([
        ctx.printNode(node.expression, node),
        node.typeParameters ? ctx.printNode(node.typeParameters, node) : ""
      ]);

    case "TSExpressionWithTypeArguments":
      return concat([
        ctx.printNode(node.expression, node),
        node.typeParameters ? ctx.printNode(node.typeParameters, node) : ""
      ]);

    case "TSTypeAliasDeclaration": {
      const semi = statementNeedsSemicolon(node as unknown as t.Statement, ctx) ? ";" : "";
      return concat([
        node.declare ? "declare " : "",
        "type ",
        ctx.printNode(node.id, node),
        node.typeParameters ? ctx.printNode(node.typeParameters, node) : "",
        " = ",
        ctx.printNode(node.typeAnnotation, node),
        semi
      ]);
    }

    case "TSInterfaceDeclaration": {
      const parts: Doc[] = [];
      if (node.declare) parts.push("declare ");
      parts.push("interface ", ctx.printNode(node.id, node));
      if (node.typeParameters) parts.push(ctx.printNode(node.typeParameters, node));
      if (node.extends && node.extends.length > 0) {
        parts.push(" extends ", join(", ", node.extends.map((e) => ctx.printNode(e, node))));
      }
      const hasBodyBreak =
        (node.body.loc?.start.line ?? 0) !== (node.body.loc?.end.line ?? 0);
      parts.push(
        ctx.config.placeOpenBraceOnNewLine ? hardline : " ",
        withComments(node.body, printTsTypeMembers(node.body.body, node.body, hasBodyBreak, ctx), ctx)
      );
      return concat(parts);
    }

    case "TSTypeLiteral": {
      const hasBreak = (node.loc?.start.line ?? 0) !== (node.loc?.end.line ?? 0);
      return printTsTypeMembers(node.members, node, hasBreak, ctx);
    }

    case "TSPropertySignature":
    case "TSMethodSignature":
    case "TSIndexSignature":
    case "TSCallSignatureDeclaration":
    case "TSConstructSignatureDeclaration":
      return printTypeElementCore(node, ctx, false);

    case "TSEnumDeclaration": {
      const members = node.members.map((m) =>
        withComments(
          m,
          concat([
            ctx.printNode(m.id, m),
            m.initializer ? [" = ", ctx.printNode(m.initializer, m)] : ""
          ]),
          ctx
        )
      );
      const danglingComments = ctx.attachments.dangling.get(node);
      const hasLineBreakDangling =
        danglingComments?.some((c) => c.type === "CommentLine" || c.value.includes("\n")) ??
        false;
      const inlineDangling = members.length === 0 && !hasLineBreakDangling;
      const dangling = printDanglingComments(node, ctx, { inline: inlineDangling });
      const isMulti =
        (node.loc?.start.line ?? 0) !== (node.loc?.end.line ?? 0) ||
        members.length > 2 ||
        hasLineBreakDangling;
      let innerDoc: Doc;
      if (members.length === 0 && dangling.length === 0) {
        innerDoc = "";
      } else if (members.length === 0 && inlineDangling) {
        innerDoc = [" ", ...dangling, " "];
      } else if (isMulti) {
        const lines: Doc[] = [];
        if (members.length > 0) {
          lines.push(join([",", hardline], members));
          const lastMember = node.members[node.members.length - 1]!;
          const tc = ctx.config.trailingComma;
          if (
            tc === "es5" ||
            tc === "all" ||
            (tc === "preserve" &&
              hasTrailingCommaInSource(ctx.source, lastMember.end ?? 0, (node.end ?? 1) - 1))
          ) {
            lines.push(",");
          }
        }
        if (dangling.length > 0) {
          if (lines.length > 0) lines.push(hardline);
          lines.push(...dangling);
        }
        innerDoc = [indent([hardline, ...lines]), hardline];
      } else {
        innerDoc = [
          " ",
          join(", ", members),
          ...(dangling.length > 0 ? [" ", ...dangling] : []),
          " "
        ];
      }
      return concat([
        node.declare ? "declare " : "",
        node.const ? "const " : "",
        "enum ",
        ctx.printNode(node.id, node),
        printBlockOpen(ctx),
        innerDoc,
        "}"
      ]);
    }

    case "TSModuleDeclaration": {
      const parts: Doc[] = [];
      if (node.declare) parts.push("declare ");
      if (!node.global && node.kind && parent?.type !== "TSModuleDeclaration") {
        parts.push(node.kind, " ");
      }
      parts.push(ctx.printNode(node.id, node));
      if (node.body) {
        if (node.body.type === "TSModuleBlock") {
          const bodyDocs = printStatementSequence(node.body.body, ctx, {
            containerStartLine: node.body.loc?.start.line,
            containerEndLine: node.body.loc?.end.line,
            containerStartOffset: node.body.start,
            containerEndOffset: node.body.end
          });
          const danglingComments = ctx.attachments.dangling.get(node.body);
          const hasLineBreakDangling =
            danglingComments?.some((c) => c.type === "CommentLine" || c.value.includes("\n")) ??
            false;
          const inlineDangling = bodyDocs.length === 0 && !hasLineBreakDangling;
          const dangling = printDanglingComments(node.body, ctx, { inline: inlineDangling });
          let blockDoc: Doc;
          if (bodyDocs.length === 0 && dangling.length === 0) {
            blockDoc = "{}";
          } else if (bodyDocs.length === 0 && inlineDangling) {
            blockDoc = concat(["{ ", ...dangling, " }"]);
          } else {
            blockDoc = concat([
              "{",
              indent([
                hardline,
                ...bodyDocs,
                ...(dangling.length > 0
                  ? [bodyDocs.length > 0 ? hardline : "", ...dangling]
                  : [])
              ]),
              hardline,
              "}"
            ]);
          }
          const openSep = ctx.config.placeOpenBraceOnNewLine ? hardline : " ";
          parts.push(openSep, withComments(node.body, blockDoc, ctx));
        } else {
          parts.push(".", ctx.printNode(node.body, node));
        }
      } else {
        const semi = statementNeedsSemicolon(node as unknown as t.Statement, ctx) ? ";" : "";
        parts.push(semi);
      }
      return concat(parts);
    }

    case "TSDeclareFunction": {
      const semi = statementNeedsSemicolon(node as unknown as t.Statement, ctx) ? ";" : "";
      return concat([
        node.declare ? "declare " : "",
        node.async ? "async " : "",
        "function",
        node.generator ? "*" : "",
        node.id ? [" ", ctx.printNode(node.id, node)] : "",
        node.typeParameters ? ctx.printNode(node.typeParameters, node) : "",
        "(",
        join(", ", node.params.map((p) => ctx.printNode(p, node))),
        ")",
        node.returnType ? ctx.printNode(node.returnType, node) : "",
        semi
      ]);
    }

    case "TSImportEqualsDeclaration": {
      const semi = statementNeedsSemicolon(node as unknown as t.Statement, ctx) ? ";" : "";
      return concat([
        node.isExport ? "export " : "",
        "import ",
        node.importKind === "type" ? "type " : "",
        ctx.printNode(node.id, node),
        " = ",
        ctx.printNode(node.moduleReference, node),
        semi
      ]);
    }

    case "TSExternalModuleReference":
      return concat([
        "require(",
        withComments(
          node.expression,
          formatJsStringLiteral(
            (node.expression.extra as { raw?: string } | undefined)?.raw,
            node.expression.value,
            ctx.resolvedQuotes.jsImports
          ),
          ctx
        ),
        ")"
      ]);

    case "TSExportAssignment": {
      const semi = statementNeedsSemicolon(node as unknown as t.Statement, ctx) ? ";" : "";
      return concat(["export = ", ctx.printNode(node.expression, node), semi]);
    }

    case "TSNamespaceExportDeclaration": {
      const semi = statementNeedsSemicolon(node as unknown as t.Statement, ctx) ? ";" : "";
      return concat(["export as namespace ", ctx.printNode(node.id, node), semi]);
    }

    case "TSDeclareMethod":
      return undefined;

    default:
      if (node.type.startsWith("TS") && typeof node.start === "number" && typeof node.end === "number") {
        ctx.tracker.markRangePrinted(ctx.comments, node.start, node.end);
        return verbatim(ctx.source.slice(node.start, node.end));
      }
      return undefined;
  }
}

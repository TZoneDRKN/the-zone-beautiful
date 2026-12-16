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
import { collectIgnoreRanges, isNodeIgnored } from "../ignore.js";
import { printDelimitedList } from "./collections.js";
import { printJsxReturn } from "./jsx.js";
import {
  extractFirstDocChar,
  formatStringLiteral,
  printCommentNode,
  printDanglingComments,
  statementNeedsSemicolon,
  withComments,
  type JsPrintContext
} from "./context.js";

const ASI_HAZARD_CHARS = new Set(["(", "[", "`", "+", "-", "/"]);

export function printBlockOpen(ctx: JsPrintContext, inlineSpace = true): Doc {
  if (ctx.config.placeOpenBraceOnNewLine) {
    return [hardline, "{"];
  }
  return inlineSpace ? " {" : "{";
}

function getLeadingLineOffset(node: t.Node, ctx: JsPrintContext): number {
  const leading = ctx.attachments.leading.get(node);
  if (leading && leading.length > 0 && leading[0]!.loc) {
    return leading[0]!.loc.start.line;
  }
  return node.loc?.start.line ?? 0;
}

function getTrailingLineOffset(node: t.Node, ctx: JsPrintContext): number {
  const trailing = ctx.attachments.trailing.get(node);
  if (trailing && trailing.length > 0) {
    const last = trailing[trailing.length - 1]!;
    if (last.loc) {
      return last.loc.end.line;
    }
  }
  return node.loc?.end.line ?? 0;
}

export function statementEndsWithSemicolon(node: t.Statement, ctx: JsPrintContext): boolean {
  if (
    node.type === "BlockStatement" ||
    node.type === "FunctionDeclaration" ||
    node.type === "ClassDeclaration" ||
    node.type === "IfStatement" ||
    node.type === "ForStatement" ||
    node.type === "ForInStatement" ||
    node.type === "ForOfStatement" ||
    node.type === "WhileStatement" ||
    node.type === "SwitchStatement" ||
    node.type === "TryStatement" ||
    node.type === "LabeledStatement" ||
    node.type === "WithStatement" ||
    node.type === "TSInterfaceDeclaration" ||
    node.type === "TSEnumDeclaration" ||
    node.type === "TSModuleDeclaration" ||
    node.type === "EmptyStatement"
  ) {
    return true;
  }
  if (node.type === "ExportNamedDeclaration" && (node.declaration?.type === "FunctionDeclaration" || node.declaration?.type === "ClassDeclaration" || node.declaration?.type === "TSInterfaceDeclaration" || node.declaration?.type === "TSEnumDeclaration" || node.declaration?.type === "TSModuleDeclaration")) {
    return true;
  }
  if (
    node.type === "ExportDefaultDeclaration" &&
    (node.declaration.type === "FunctionDeclaration" ||
      node.declaration.type === "ClassDeclaration" ||
      (node.declaration as t.Node).type === "TSInterfaceDeclaration")
  ) {
    return true;
  }
  return statementNeedsSemicolon(node, ctx);
}

export function printStatementSequence(
  stmts: readonly t.Statement[],
  ctx: JsPrintContext,
  options?: {
    readonly containerStartLine?: number | undefined;
    readonly containerEndLine?: number | undefined;
    readonly isProgram?: boolean | undefined;
  }
): Doc[] {
  const ignoreSpans = collectIgnoreRanges(ctx.comments, stmts);
  const parts: Doc[] = [];
  let prevNode: t.Statement | undefined;
  let prevHasSemi = true;
  let idx = 0;

  while (idx < stmts.length) {
    const span = ignoreSpans.find((s) => s.startIndex === idx);
    if (span) {
      const firstNode = stmts[span.startIndex]!;
      const lastNode = stmts[span.endIndex]!;
      const rawStart = firstNode.start ?? 0;
      const rawEnd = lastNode.end ?? rawStart;

      // Print any start/end directive comments anchored around the span
      for (const c of ctx.comments) {
        const cStart = c.start ?? 0;
        const cEnd = c.end ?? 0;
        if (!ctx.tracker.hasPrinted(c.id)) {
          if (cEnd === span.startCommentEnd || cStart === span.endCommentStart) {
            // Directive comments printed around verbatim slice
          }
        }
      }

      if (prevNode) {
        parts.push(hardline);
        const gap = getLeadingLineOffset(firstNode, ctx) - getTrailingLineOffset(prevNode, ctx);
        if (gap > 1) {
          parts.push(hardline);
        }
      }

      // Emit leading comments of firstNode if outside rawStart
      const sliceText = ctx.source.slice(rawStart, rawEnd);
      const leadingFirst = ctx.attachments.leading.get(firstNode);
      if (leadingFirst) {
        for (const c of leadingFirst) {
          if (!ctx.tracker.hasPrinted(c.id)) {
            parts.push(printCommentNode(c, ctx), hardline);
          }
        }
      }

      ctx.tracker.markRangePrinted(ctx.comments, rawStart, rawEnd);
      parts.push(verbatim(sliceText));

      // Account for any trailing comments attached to nodes in the ignored span
      for (let k = span.startIndex; k <= span.endIndex; k++) {
        const n = stmts[k]!;
        const leadingN = k > span.startIndex ? ctx.attachments.leading.get(n) : undefined;
        if (leadingN) {
          for (const c of leadingN) {
            if (!ctx.tracker.hasPrinted(c.id)) {
              ctx.tracker.markPrinted(c.id);
            }
          }
        }
        const trailingN = ctx.attachments.trailing.get(n);
        if (trailingN) {
          for (const c of trailingN) {
            if (!ctx.tracker.hasPrinted(c.id)) {
              parts.push(" ", printCommentNode(c, ctx));
            }
          }
        }
      }

      prevNode = lastNode;
      prevHasSemi = sliceText.trimEnd().endsWith(";");
      idx = span.endIndex + 1;
      continue;
    }

    const stmt = stmts[idx]!;
    idx++;

    // Suppress redundant standalone EmptyStatement while preserving its attached comments
    if (stmt.type === "EmptyStatement") {
      const leading = ctx.attachments.leading.get(stmt);
      const trailing = ctx.attachments.trailing.get(stmt);
      const dangling = ctx.attachments.dangling.get(stmt);
      for (const list of [leading, trailing, dangling]) {
        if (list) {
          for (const c of list) {
            if (!ctx.tracker.hasPrinted(c.id)) {
              if (parts.length > 0) {
                parts.push(hardline);
              }
              parts.push(printCommentNode(c, ctx));
            }
          }
        }
      }
      continue;
    }

    const rawNodeStart = stmt.start ?? 0;
    const rawNodeEnd = stmt.end ?? rawNodeStart;

    if (isNodeIgnored(stmt, ctx.attachments)) {
      if (prevNode) {
        parts.push(hardline);
        const gap = getLeadingLineOffset(stmt, ctx) - getTrailingLineOffset(prevNode, ctx);
        if (gap > 1) {
          parts.push(hardline);
        }
      }
      const leading = ctx.attachments.leading.get(stmt) ?? [];
      for (const c of leading) {
        if (!ctx.tracker.hasPrinted(c.id)) {
          parts.push(printCommentNode(c, ctx), hardline);
        }
      }
      ctx.tracker.markRangePrinted(ctx.comments, rawNodeStart, rawNodeEnd);
      parts.push(verbatim(ctx.source.slice(rawNodeStart, rawNodeEnd)));
      const trailing = ctx.attachments.trailing.get(stmt) ?? [];
      for (const c of trailing) {
        if (!ctx.tracker.hasPrinted(c.id)) {
          parts.push(" ", printCommentNode(c, ctx));
        }
      }
      prevNode = stmt;
      prevHasSemi = ctx.source.slice(rawNodeStart, rawNodeEnd).trimEnd().endsWith(";");
      continue;
    }

    const stmtCoreDoc = printSingleStatement(stmt, ctx);
    const firstChar = extractFirstDocChar(stmtCoreDoc);
    const needsDefensiveSemi =
      !prevHasSemi &&
      firstChar !== undefined &&
      (ASI_HAZARD_CHARS.has(firstChar) ||
        (firstChar === "<" && ctx.languageId === "typescript"));

    const wrappedDoc = withComments(
      stmt,
      needsDefensiveSemi ? [";", stmtCoreDoc] : stmtCoreDoc,
      ctx
    );

    if (!prevNode) {
      if (
        !options?.isProgram &&
        ctx.config.preserveEdgeBlankLines &&
        options?.containerStartLine !== undefined
      ) {
        const gapFromBrace = getLeadingLineOffset(stmt, ctx) - options.containerStartLine;
        if (gapFromBrace > 1) {
          parts.push(hardline);
        }
      }
    } else {
      parts.push(hardline);
      const gap = getLeadingLineOffset(stmt, ctx) - getTrailingLineOffset(prevNode, ctx);
      if (gap > 1) {
        const extraBlanks = Math.min(gap - 1, ctx.config.maxBlankLines);
        for (let b = 0; b < extraBlanks; b++) {
          parts.push(hardline);
        }
      }
    }

    parts.push(wrappedDoc);
    prevNode = stmt;
    prevHasSemi = statementEndsWithSemicolon(stmt, ctx);
  }

  if (
    prevNode &&
    !options?.isProgram &&
    ctx.config.preserveEdgeBlankLines &&
    options?.containerEndLine !== undefined
  ) {
    const gapToBrace = options.containerEndLine - getTrailingLineOffset(prevNode, ctx);
    if (gapToBrace > 1) {
      parts.push(hardline);
    }
  }

  return parts;
}

function printDirective(directive: t.Directive, ctx: JsPrintContext): Doc {
  const semi = statementNeedsSemicolon(directive as unknown as t.Statement, ctx) ? ";" : "";
  const raw = (directive.value.extra as { raw?: string } | undefined)?.raw;
  return withComments(
    directive,
    [raw ?? JSON.stringify(directive.value.value), semi],
    ctx
  );
}

export function printProgram(program: t.Program, ctx: JsPrintContext): Doc {
  const parts: Doc[] = [];

  if (program.interpreter) {
    parts.push(`#!${program.interpreter.value}`, hardline);
  }

  for (const dir of program.directives) {
    parts.push(printDirective(dir, ctx), hardline);
  }

  const bodyDocs = printStatementSequence(program.body, ctx, { isProgram: true });
  parts.push(...bodyDocs);

  const dangling = printDanglingComments(program, ctx);
  if (dangling.length > 0) {
    if (parts.length > 0) {
      parts.push(hardline);
    }
    parts.push(...dangling);
  }

  return concat(parts);
}

export function printBlockStatement(block: t.BlockStatement, ctx: JsPrintContext): Doc {
  const innerParts: Doc[] = [];
  for (const dir of block.directives) {
    innerParts.push(printDirective(dir, ctx), hardline);
  }
  const bodyDocs = printStatementSequence(block.body, ctx, {
    containerStartLine: block.loc?.start.line,
    containerEndLine: block.loc?.end.line
  });
  innerParts.push(...bodyDocs);

  const dangling = printDanglingComments(block, ctx);
  if (dangling.length > 0) {
    if (innerParts.length > 0) {
      innerParts.push(hardline);
    }
    innerParts.push(...dangling);
  }

  if (innerParts.length === 0) {
    return "{}";
  }

  return concat(["{", indent([hardline, ...innerParts]), hardline, "}"]);
}

function printBodyWithBraces(body: t.Statement, ctx: JsPrintContext): Doc {
  if (body.type === "BlockStatement") {
    return [printBlockOpen(ctx), body.body.length === 0 && (ctx.attachments.dangling.get(body)?.length ?? 0) === 0 ? "}" : [
      indent([
        hardline,
        ...printStatementSequence(body.body, ctx, {
          containerStartLine: body.loc?.start.line,
          containerEndLine: body.loc?.end.line
        }),
        ...printDanglingComments(body, ctx).map((d) => [hardline, d])
      ]),
      hardline,
      "}"
    ]];
  }
  return indent([hardline, ctx.printNode(body)]);
}

function printFunctionParamsDoc(
  params: readonly (t.Identifier | t.Pattern | t.RestElement | t.TSParameterProperty)[],
  ctx: JsPrintContext,
  parent: t.FunctionDeclaration | t.FunctionExpression
): Doc {
  if (params.length === 0) {
    const dangling = printDanglingComments(parent, ctx, { inline: true });
    return dangling.length > 0 ? ["(", ...dangling, ")"] : "()";
  }
  const openEnd = (parent.typeParameters?.end ?? parent.id?.end ?? parent.start ?? 0) + 1;
  const closeStart = parent.returnType?.start ?? parent.body.start ?? parent.end ?? openEnd;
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

export function printStatementNode(node: t.Node, ctx: JsPrintContext): Doc | undefined {
  if (!t.isStatement(node)) {
    return undefined;
  }
  return printSingleStatement(node, ctx);
}

function printSingleStatement(stmt: t.Statement, ctx: JsPrintContext): Doc {
  const semi = statementNeedsSemicolon(stmt, ctx) ? ";" : "";

  switch (stmt.type) {
    case "BlockStatement":
      return printBlockStatement(stmt, ctx);

    case "ExpressionStatement":
      return concat([ctx.printNode(stmt.expression, stmt, "expression"), semi]);

    case "VariableDeclaration": {
      const decls = stmt.declarations.map((d) => ctx.printNode(d, stmt));
      const declarePrefix = stmt.declare ? "declare " : "";
      return concat([declarePrefix, stmt.kind, " ", join([",", line], decls), semi]);
    }

    case "ReturnStatement": {
      const dangling = printDanglingComments(stmt, ctx, { inline: true });
      if (!stmt.argument) {
        if (dangling.length > 0) {
          return concat(["return ", ...dangling, semi]);
        }
        return concat(["return", semi]);
      }
      if (stmt.argument.type === "JSXElement" || stmt.argument.type === "JSXFragment") {
        return printJsxReturn(stmt, stmt.argument, semi, ctx);
      }
      return concat(["return ", ctx.printNode(stmt.argument, stmt, "argument"), semi]);
    }

    case "ThrowStatement":
      return concat(["throw ", ctx.printNode(stmt.argument, stmt, "argument"), semi]);

    case "BreakStatement":
      return concat([stmt.label ? `break ${stmt.label.name}` : "break", semi]);

    case "ContinueStatement":
      return concat([stmt.label ? `continue ${stmt.label.name}` : "continue", semi]);

    case "DebuggerStatement":
      return concat(["debugger", semi]);

    case "EmptyStatement":
      return ";";

    case "IfStatement": {
      const parts: Doc[] = [
        "if (",
        ctx.printNode(stmt.test, stmt, "test"),
        ")",
        stmt.consequent.type === "BlockStatement"
          ? printBodyWithBraces(stmt.consequent, ctx)
          : indent([hardline, ctx.printNode(stmt.consequent, stmt, "consequent")])
      ];
      if (stmt.alternate) {
        const elseSep = ctx.config.placeOpenBraceOnNewLine && stmt.consequent.type === "BlockStatement" ? hardline : " ";
        parts.push(elseSep, "else");
        if (stmt.alternate.type === "IfStatement") {
          parts.push(" ", printSingleStatement(stmt.alternate, ctx));
        } else if (stmt.alternate.type === "BlockStatement") {
          parts.push(printBodyWithBraces(stmt.alternate, ctx));
        } else {
          parts.push(indent([hardline, ctx.printNode(stmt.alternate, stmt, "alternate")]));
        }
      }
      return concat(parts);
    }

    case "WhileStatement":
      return concat([
        "while (",
        ctx.printNode(stmt.test, stmt, "test"),
        ")",
        stmt.body.type === "EmptyStatement"
          ? ";"
          : stmt.body.type === "BlockStatement"
            ? printBodyWithBraces(stmt.body, ctx)
            : indent([hardline, ctx.printNode(stmt.body, stmt, "body")])
      ]);

    case "DoWhileStatement":
      return concat([
        "do",
        printBodyWithBraces(stmt.body, ctx),
        ctx.config.placeOpenBraceOnNewLine ? hardline : " ",
        "while (",
        ctx.printNode(stmt.test, stmt, "test"),
        ")",
        semi
      ]);

    case "ForStatement":
      return concat([
        "for (",
        stmt.init ? ctx.printNode(stmt.init, stmt, "init") : "",
        "; ",
        stmt.test ? ctx.printNode(stmt.test, stmt, "test") : "",
        "; ",
        stmt.update ? ctx.printNode(stmt.update, stmt, "update") : "",
        ")",
        stmt.body.type === "EmptyStatement" ? ";" : printBodyWithBraces(stmt.body, ctx)
      ]);

    case "ForInStatement":
      return concat([
        "for (",
        ctx.printNode(stmt.left, stmt, "left"),
        " in ",
        ctx.printNode(stmt.right, stmt, "right"),
        ")",
        stmt.body.type === "EmptyStatement" ? ";" : printBodyWithBraces(stmt.body, ctx)
      ]);

    case "ForOfStatement":
      return concat([
        stmt.await ? "for await (" : "for (",
        ctx.printNode(stmt.left, stmt, "left"),
        " of ",
        ctx.printNode(stmt.right, stmt, "right"),
        ")",
        stmt.body.type === "EmptyStatement" ? ";" : printBodyWithBraces(stmt.body, ctx)
      ]);

    case "TryStatement": {
      const parts: Doc[] = ["try", printBodyWithBraces(stmt.block, ctx)];
      if (stmt.handler) {
        const sep = ctx.config.placeOpenBraceOnNewLine ? hardline : " ";
        parts.push(
          sep,
          stmt.handler.param ? ["catch (", ctx.printNode(stmt.handler.param, stmt.handler), ")"] : "catch",
          printBodyWithBraces(stmt.handler.body, ctx)
        );
      }
      if (stmt.finalizer) {
        const sep = ctx.config.placeOpenBraceOnNewLine ? hardline : " ";
        parts.push(sep, "finally", printBodyWithBraces(stmt.finalizer, ctx));
      }
      return concat(parts);
    }

    case "SwitchStatement": {
      const cases = stmt.cases.map((c) => {
        const header: Doc = c.test ? ["case ", ctx.printNode(c.test, c), ":"] : "default:";
        const body =
          c.consequent.length > 0
            ? indent([hardline, ...printStatementSequence(c.consequent, ctx)])
            : "";
        return withComments(c, concat([header, body]), ctx);
      });
      return concat([
        "switch (",
        ctx.printNode(stmt.discriminant, stmt, "discriminant"),
        ")",
        printBlockOpen(ctx),
        cases.length > 0 ? [indent([hardline, join(hardline, cases)]), hardline] : "",
        "}"
      ]);
    }

    case "LabeledStatement":
      return concat([stmt.label.name, ": ", ctx.printNode(stmt.body, stmt, "body")]);

    case "FunctionDeclaration": {
      const parts: Doc[] = [];
      if (stmt.declare) parts.push("declare ");
      if (stmt.async) parts.push("async ");
      parts.push("function");
      if (stmt.generator) parts.push("*");
      if (stmt.id) parts.push(" ", stmt.id.name);
      if (stmt.typeParameters) parts.push(ctx.printNode(stmt.typeParameters, stmt));
      parts.push(printFunctionParamsDoc(stmt.params, ctx, stmt));
      if (stmt.returnType) parts.push(ctx.printNode(stmt.returnType, stmt));
      parts.push(printBodyWithBraces(stmt.body, ctx));
      return concat(parts);
    }

    case "ClassDeclaration":
      return printClassLike(stmt, ctx);

    case "ImportDeclaration": {
      const parts: Doc[] = ["import "];
      if (stmt.importKind === "type") parts.push("type ");
      if (stmt.specifiers.length === 0) {
        const dangling = printDanglingComments(stmt, ctx, { inline: true });
        if (dangling.length > 0) {
          parts.push("{ ", ...dangling, " } from ");
        }
      } else {
        const defaults = stmt.specifiers.filter((s) => s.type === "ImportDefaultSpecifier");
        const namespaces = stmt.specifiers.filter((s) => s.type === "ImportNamespaceSpecifier");
        const named = stmt.specifiers.filter((s) => s.type === "ImportSpecifier");
        const segs: Doc[] = [];
        for (const d of defaults) segs.push(d.local.name);
        for (const n of namespaces) segs.push(`* as ${n.local.name}`);
        if (named.length > 0) {
          const openStart = ctx.source.indexOf("{", stmt.start ?? 0);
          const closeEnd = ctx.source.indexOf("}", named[named.length - 1]!.end ?? openStart);
          segs.push(
            printDelimitedList(
              {
                items: named,
                openDelim: "{",
                closeDelim: "}",
                openEndOffset: openStart >= 0 ? openStart + 1 : (stmt.start ?? 0),
                closeStartOffset: closeEnd >= 0 ? closeEnd : (stmt.source.start ?? stmt.end ?? 0),
                mode: ctx.config.lineBreaks.imports,
                bracketSpacing: ctx.config.bracketSpacing,
                trailingCommaCategory: "es5",
                containerNode: stmt,
                printItem: (s) => {
                  const typePrefix = s.importKind === "type" ? "type " : "";
                  const impName =
                    s.imported.type === "Identifier"
                      ? s.imported.name
                      : JSON.stringify(s.imported.value);
                  return withComments(
                    s,
                    impName === s.local.name
                      ? `${typePrefix}${impName}`
                      : `${typePrefix}${impName} as ${s.local.name}`,
                    ctx
                  );
                }
              },
              ctx
            )
          );
        }
        parts.push(join(", ", segs), " from ");
      }
      parts.push(
        formatStringLiteral(
          (stmt.source.extra as { raw?: string } | undefined)?.raw,
          stmt.source.value,
          ctx.resolvedQuotes.jsImports
        ),
        semi
      );
      return concat(parts);
    }

    case "ExportNamedDeclaration": {
      const parts: Doc[] = ["export "];
      if (stmt.declaration) {
        parts.push(ctx.printNode(stmt.declaration, stmt));
        return concat(parts);
      }
      if (stmt.exportKind === "type") parts.push("type ");
      const openStart = ctx.source.indexOf("{", stmt.start ?? 0);
      const lastSpec = stmt.specifiers[stmt.specifiers.length - 1];
      const closeEnd = lastSpec
        ? ctx.source.indexOf("}", lastSpec.end ?? openStart)
        : openStart + 1;
      parts.push(
        printDelimitedList(
          {
            items: stmt.specifiers,
            openDelim: "{",
            closeDelim: "}",
            openEndOffset: openStart >= 0 ? openStart + 1 : (stmt.start ?? 0),
            closeStartOffset: closeEnd >= 0 ? closeEnd : (stmt.end ?? 0),
            mode: ctx.config.lineBreaks.imports,
            bracketSpacing: ctx.config.bracketSpacing,
            trailingCommaCategory: "es5",
            containerNode: stmt,
            printItem: (s) => {
              if (s.type === "ExportSpecifier") {
                const local = s.local.name;
                const exported =
                  s.exported.type === "Identifier" ? s.exported.name : JSON.stringify(s.exported.value);
                return withComments(s, local === exported ? local : `${local} as ${exported}`, ctx);
              }
              return `* as ${s.exported.name}`;
            }
          },
          ctx
        )
      );
      if (stmt.source) {
        parts.push(
          " from ",
          formatStringLiteral(
            (stmt.source.extra as { raw?: string } | undefined)?.raw,
            stmt.source.value,
            ctx.resolvedQuotes.jsImports
          )
        );
      }
      parts.push(semi);
      return concat(parts);
    }

    case "ExportDefaultDeclaration":
      return concat([
        "export default ",
        ctx.printNode(stmt.declaration, stmt),
        stmt.declaration.type === "FunctionDeclaration" ||
        stmt.declaration.type === "ClassDeclaration" ||
        (stmt.declaration as t.Node).type === "TSInterfaceDeclaration"
          ? ""
          : semi
      ]);

    case "ExportAllDeclaration":
      return concat([
        "export ",
        stmt.exportKind === "type" ? "type " : "",
        "* from ",
        formatStringLiteral(
          (stmt.source.extra as { raw?: string } | undefined)?.raw,
          stmt.source.value,
          ctx.resolvedQuotes.jsImports
        ),
        semi
      ]);

    default:
      return ctx.printNode(stmt);
  }
}

export function printClassLike(
  node: t.ClassDeclaration | t.ClassExpression,
  ctx: JsPrintContext
): Doc {
  const parts: Doc[] = [];
  if (node.decorators && node.decorators.length > 0) {
    for (const dec of node.decorators) {
      parts.push("@", ctx.printNode(dec.expression, dec), hardline);
    }
  }
  if (node.type === "ClassDeclaration" && node.declare) parts.push("declare ");
  if ("abstract" in node && node.abstract) parts.push("abstract ");
  parts.push("class");
  if (node.id) parts.push(" ", node.id.name);
  if (node.typeParameters) parts.push(ctx.printNode(node.typeParameters, node));
  if (node.superClass) {
    parts.push(" extends ", ctx.printNode(node.superClass, node));
    if (node.superTypeParameters) {
      parts.push(ctx.printNode(node.superTypeParameters, node));
    }
  }
  if (node.implements && node.implements.length > 0) {
    parts.push(" implements ", join(", ", node.implements.map((i) => ctx.printNode(i, node))));
  }

  const body = node.body;
  const members = body.body;
  const dangling = printDanglingComments(body, ctx);
  if (members.length === 0 && dangling.length === 0) {
    parts.push(printBlockOpen(ctx), "}");
    return concat(parts);
  }

  const memberDocs = members.map((m) => ctx.printNode(m, body));
  parts.push(
    printBlockOpen(ctx),
    indent([hardline, join(hardline, [...memberDocs, ...dangling])]),
    hardline,
    "}"
  );
  return concat(parts);
}

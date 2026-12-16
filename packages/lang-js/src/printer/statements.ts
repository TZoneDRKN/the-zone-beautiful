import * as t from "@babel/types";
import {
  concat,
  hardline,
  indent,
  join,
  line,
  verbatim,
  type Doc
} from "@the-zone-beautiful/core";
import { collectIgnoreRanges, isNodeIgnored } from "../ignore.js";
import { printDelimitedList, printFunctionParamsDoc } from "./collections.js";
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

    const stmtCoreDoc =
      printSingleStatement(stmt, ctx) ??
      ctx.printTsNode(stmt) ??
      printVerbatimStatementFallback(stmt, ctx);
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

export function printBodyWithBraces(body: t.Statement, ctx: JsPrintContext): Doc {
  if (body.type === "BlockStatement") {
    const innerParts: Doc[] = [];
    const dirDocs = body.directives.map((dir) => printDirective(dir, ctx));
    const bodyDocs = printStatementSequence(body.body, ctx, {
      containerStartLine: body.loc?.start.line,
      containerEndLine: body.loc?.end.line
    });
    if (dirDocs.length > 0) {
      innerParts.push(join(hardline, dirDocs));
      if (bodyDocs.length > 0) {
        innerParts.push(hardline);
      }
    }
    innerParts.push(...bodyDocs);

    const dangling = printDanglingComments(body, ctx);
    if (dangling.length > 0) {
      if (innerParts.length > 0) {
        innerParts.push(hardline);
      }
      innerParts.push(...dangling);
    }

    const openSep: Doc = ctx.config.placeOpenBraceOnNewLine ? hardline : " ";
    const blockDoc: Doc =
      innerParts.length === 0
        ? "{}"
        : concat(["{", indent([hardline, ...innerParts]), hardline, "}"]);
    return concat([openSep, withComments(body, blockDoc, ctx)]);
  }
  return indent([hardline, ctx.printNode(body)]);
}

function formatExportName(node: t.Identifier | t.StringLiteral, ctx: JsPrintContext): string {
  return node.type === "Identifier"
    ? node.name
    : formatStringLiteral(
        (node.extra as { raw?: string } | undefined)?.raw,
        node.value,
        ctx.resolvedQuotes.jsImports
      );
}

function hasTrailingLineComment(node: t.Node | null | undefined, ctx: JsPrintContext): boolean {
  return Boolean(node && ctx.attachments.trailing.get(node)?.some((c) => c.type === "CommentLine"));
}

function hasLeadingLineBreakComment(node: t.Node, ctx: JsPrintContext): boolean {
  const leading = ctx.attachments.leading.get(node);
  if (!leading || leading.length === 0) {
    return false;
  }
  for (let i = 0; i < leading.length; i++) {
    const c = leading[i]!;
    if (c.type === "CommentLine" || c.value.includes("\n")) {
      return true;
    }
    const nextStart = i + 1 < leading.length ? (leading[i + 1]!.start ?? 0) : (node.start ?? 0);
    const cEnd = c.end ?? 0;
    if (cEnd < nextStart && ctx.source.slice(cEnd, nextStart).includes("\n")) {
      return true;
    }
  }
  return false;
}

function printImportAttributes(
  attributes: readonly t.ImportAttribute[] | null | undefined,
  ctx: JsPrintContext
): Doc {
  if (!attributes || attributes.length === 0) {
    return "";
  }
  const pad = ctx.config.bracketSpacing ? " " : "";
  const items = attributes.map((attr) => {
    const keyDoc =
      attr.key.type === "Identifier"
        ? attr.key.name
        : formatStringLiteral(
            (attr.key.extra as { raw?: string } | undefined)?.raw,
            attr.key.value,
            ctx.resolvedQuotes.jsImports
          );
    const valDoc = formatStringLiteral(
      (attr.value.extra as { raw?: string } | undefined)?.raw,
      attr.value.value,
      ctx.resolvedQuotes.jsImports
    );
    return withComments(attr, concat([keyDoc, ": ", valDoc]), ctx);
  });
  return concat([" with {", pad, join(", ", items), pad, "}"]);
}

function printVerbatimStatementFallback(stmt: t.Statement, ctx: JsPrintContext): Doc {
  if (typeof stmt.start === "number" && typeof stmt.end === "number") {
    ctx.tracker.markRangePrinted(ctx.comments, stmt.start, stmt.end);
    return verbatim(ctx.source.slice(stmt.start, stmt.end));
  }
  return "";
}

export function printStatementNode(
  node: t.Node,
  ctx: JsPrintContext,
  parent?: t.Node,
  key?: string
): Doc | undefined {
  if (!t.isStatement(node)) {
    return undefined;
  }
  return printSingleStatement(node, ctx, parent, key);
}

function printSingleStatement(
  stmt: t.Statement,
  ctx: JsPrintContext,
  parent?: t.Node,
  key?: string
): Doc | undefined {
  const semi = statementNeedsSemicolon(stmt, ctx) ? ";" : "";

  switch (stmt.type) {
    case "BlockStatement":
      return printBlockStatement(stmt, ctx);

    case "ExpressionStatement":
      return concat([ctx.printNode(stmt.expression, stmt, "expression"), semi]);

    case "VariableDeclaration": {
      const decls = stmt.declarations.map((d) => ctx.printNode(d, stmt));
      const declarePrefix = stmt.declare ? "declare " : "";
      const isForClause =
        (parent?.type === "ForStatement" && key === "init") ||
        ((parent?.type === "ForInStatement" || parent?.type === "ForOfStatement") && key === "left");
      return concat([declarePrefix, stmt.kind, " ", join([",", line], decls), isForClause ? "" : semi]);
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
      const argDoc = ctx.printNode(stmt.argument, stmt, "argument");
      if (hasLeadingLineBreakComment(stmt.argument, ctx)) {
        return concat(["return (", indent([hardline, argDoc]), hardline, ")", semi]);
      }
      return concat(["return ", argDoc, semi]);
    }

    case "ThrowStatement": {
      const argDoc = ctx.printNode(stmt.argument, stmt, "argument");
      if (hasLeadingLineBreakComment(stmt.argument, ctx)) {
        return concat(["throw (", indent([hardline, argDoc]), hardline, ")", semi]);
      }
      return concat(["throw ", argDoc, semi]);
    }

    case "BreakStatement":
      return concat([stmt.label ? `break ${stmt.label.name}` : "break", semi]);

    case "ContinueStatement":
      return concat([stmt.label ? `continue ${stmt.label.name}` : "continue", semi]);

    case "DebuggerStatement":
      return concat(["debugger", semi]);

    case "EmptyStatement":
      return ";";

    case "IfStatement": {
      const consequentHasTrailingLineComment = hasTrailingLineComment(stmt.consequent, ctx);
      const parts: Doc[] = [
        "if (",
        ctx.printNode(stmt.test, stmt, "test"),
        ")",
        stmt.consequent.type === "BlockStatement"
          ? printBodyWithBraces(stmt.consequent, ctx)
          : indent([hardline, ctx.printNode(stmt.consequent, stmt, "consequent")])
      ];
      if (stmt.alternate) {
        const elseSep =
          consequentHasTrailingLineComment ||
          (ctx.config.placeOpenBraceOnNewLine && stmt.consequent.type === "BlockStatement")
            ? hardline
            : " ";
        parts.push(elseSep, "else");
        if (stmt.alternate.type === "IfStatement") {
          parts.push(" ", ctx.printNode(stmt.alternate, stmt, "alternate"));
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
        ctx.config.placeOpenBraceOnNewLine || hasTrailingLineComment(stmt.body, ctx)
          ? hardline
          : " ",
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
        const sep =
          ctx.config.placeOpenBraceOnNewLine ||
          hasTrailingLineComment(stmt.block, ctx) ||
          hasLeadingLineBreakComment(stmt.handler, ctx)
            ? hardline
            : " ";
        const handlerDoc = withComments(
          stmt.handler,
          concat([
            stmt.handler.param ? ["catch (", ctx.printNode(stmt.handler.param, stmt.handler), ")"] : "catch",
            printBodyWithBraces(stmt.handler.body, ctx)
          ]),
          ctx
        );
        parts.push(sep, handlerDoc);
      }
      if (stmt.finalizer) {
        const prevEndsWithLineComment = stmt.handler
          ? hasTrailingLineComment(stmt.handler, ctx) ||
            hasTrailingLineComment(stmt.handler.body, ctx)
          : hasTrailingLineComment(stmt.block, ctx);
        const sep =
          ctx.config.placeOpenBraceOnNewLine ||
          prevEndsWithLineComment ||
          hasLeadingLineBreakComment(stmt.finalizer, ctx)
            ? hardline
            : " ";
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
      const danglingComments = ctx.attachments.dangling.get(stmt);
      const hasLineBreakDangling =
        danglingComments?.some((c) => c.type === "CommentLine" || c.value.includes("\n")) ??
        false;
      const inlineDangling = cases.length === 0 && !hasLineBreakDangling;
      const dangling = printDanglingComments(stmt, ctx, { inline: inlineDangling });
      let bodyParts: Doc;
      if (cases.length === 0 && dangling.length === 0) {
        bodyParts = "";
      } else if (cases.length === 0 && inlineDangling) {
        bodyParts = [" ", ...dangling, " "];
      } else {
        bodyParts = [
          indent([
            hardline,
            join(hardline, cases),
            ...(dangling.length > 0 ? [cases.length > 0 ? hardline : "", ...dangling] : [])
          ]),
          hardline
        ];
      }
      return concat([
        "switch (",
        ctx.printNode(stmt.discriminant, stmt, "discriminant"),
        ")",
        printBlockOpen(ctx),
        bodyParts,
        "}"
      ]);
    }

    case "LabeledStatement":
      return concat([stmt.label.name, ": ", ctx.printNode(stmt.body, stmt, "body")]);

    case "WithStatement":
      return concat([
        "with (",
        ctx.printNode(stmt.object, stmt, "object"),
        ")",
        stmt.body.type === "EmptyStatement" ? ";" : printBodyWithBraces(stmt.body, ctx)
      ]);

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
        for (const d of defaults) {
          segs.push(withComments(d, ctx.printNode(d.local, d), ctx));
        }
        for (const ns of namespaces) {
          segs.push(withComments(ns, concat(["* as ", ctx.printNode(ns.local, ns)]), ctx));
        }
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
                  const impName = formatExportName(s.imported, ctx);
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
        printImportAttributes(stmt.attributes, ctx),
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

      if (stmt.specifiers.length === 0) {
        const danglingComments = ctx.attachments.dangling.get(stmt);
        const hasLineBreakDangling =
          danglingComments?.some((c) => c.type === "CommentLine" || c.value.includes("\n")) ??
          false;
        const dangling = printDanglingComments(stmt, ctx, { inline: !hasLineBreakDangling });
        if (dangling.length === 0) {
          parts.push("{}");
        } else if (hasLineBreakDangling) {
          parts.push(concat(["{", indent([hardline, ...dangling]), hardline, "}"]));
        } else {
          const pad = ctx.config.bracketSpacing ? " " : "";
          parts.push(concat(["{", pad, ...dangling, pad, "}"]));
        }
      } else {
        const defaultSpecs = stmt.specifiers.filter((s) => s.type === "ExportDefaultSpecifier");
        const nsSpecs = stmt.specifiers.filter((s) => s.type === "ExportNamespaceSpecifier");
        const namedSpecs = stmt.specifiers.filter((s) => s.type === "ExportSpecifier");
        const segs: Doc[] = [];

        for (const d of defaultSpecs) {
          segs.push(withComments(d, d.exported.name, ctx));
        }
        for (const ns of nsSpecs) {
          const exportedDoc = formatExportName(
            ns.exported as t.Identifier | t.StringLiteral,
            ctx
          );
          segs.push(withComments(ns, `* as ${exportedDoc}`, ctx));
        }
        if (namedSpecs.length > 0) {
          const openStart = ctx.source.indexOf("{", stmt.start ?? 0);
          const lastSpec = namedSpecs[namedSpecs.length - 1]!;
          const closeEnd = ctx.source.indexOf("}", lastSpec.end ?? openStart);
          segs.push(
            printDelimitedList(
              {
                items: namedSpecs,
                openDelim: "{",
                closeDelim: "}",
                openEndOffset: openStart >= 0 ? openStart + 1 : (stmt.start ?? 0),
                closeStartOffset: closeEnd >= 0 ? closeEnd : (stmt.end ?? 0),
                mode: ctx.config.lineBreaks.imports,
                bracketSpacing: ctx.config.bracketSpacing,
                trailingCommaCategory: "es5",
                containerNode: stmt,
                printItem: (s) => {
                  const typePrefix = s.exportKind === "type" ? "type " : "";
                  const local = formatExportName(
                    s.local as t.Identifier | t.StringLiteral,
                    ctx
                  );
                  const exported = formatExportName(
                    s.exported as t.Identifier | t.StringLiteral,
                    ctx
                  );
                  return withComments(
                    s,
                    local === exported ? `${typePrefix}${local}` : `${typePrefix}${local} as ${exported}`,
                    ctx
                  );
                }
              },
              ctx
            )
          );
        }
        parts.push(join(", ", segs));
      }

      if (stmt.source) {
        parts.push(
          " from ",
          formatStringLiteral(
            (stmt.source.extra as { raw?: string } | undefined)?.raw,
            stmt.source.value,
            ctx.resolvedQuotes.jsImports
          ),
          printImportAttributes(stmt.attributes, ctx)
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
        printImportAttributes(stmt.attributes, ctx),
        semi
      ]);

    default:
      return undefined;
  }
}

export function printClassLike(
  node: t.ClassDeclaration | t.ClassExpression,
  ctx: JsPrintContext
): Doc {
  const parts: Doc[] = [];
  if (node.decorators && node.decorators.length > 0) {
    for (const dec of node.decorators) {
      parts.push(withComments(dec, ["@", ctx.printNode(dec.expression, dec)], ctx), hardline);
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

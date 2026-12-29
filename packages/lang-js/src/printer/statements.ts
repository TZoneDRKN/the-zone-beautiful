import * as t from "@babel/types";
import {
  breakParent,
  lineSuffix,
  concat,
  hardline,
  hasLineBreakBetween,
  indent,
  join,
  line,
  lineSuffixBoundary,
  verbatim,
  type Doc
} from "@the-zone-beautiful/core";
import { collectIgnoreRanges, isNodeIgnored } from "../ignore.js";
import { printDelimitedList, printFunctionParamsDoc } from "./collections.js";
import { printJsxReturn } from "./jsx.js";
import {
  importGroup,
  isSortableImport,
  pinnedCommentCount,
  sortImportDeclarations,
  sortImportSpecifiers
} from "./imports.js";
import {
  blankLinesAfter,
  extractFirstDocChar,
  formatStringLiteral,
  printCommentNode,
  printDanglingComments,
  statementNeedsSemicolon,
  withComments,
  type JsPrintContext
} from "./context.js";

const ASI_HAZARD_CHARS = new Set(["(", "[", "`", "+", "-", "/"]);

function needsGuard(firstChar: string | undefined, prevHasSemi: boolean): boolean {
  return !prevHasSemi && firstChar !== undefined && (ASI_HAZARD_CHARS.has(firstChar) || firstChar === "<");
}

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

function printTrailingCommentsWithNewlines(
  node: t.Node,
  parts: Doc[],
  ctx: JsPrintContext
): void {
  const trailing = ctx.attachments.trailing.get(node);
  if (!trailing || trailing.length === 0) {
    return;
  }
  let brokeLine = false;
  for (const c of trailing) {
    if (!ctx.tracker.hasPrinted(c.id)) {
      const nEnd = node.end ?? 0;
      const cStart = c.start ?? 0;
      const onSameLine =
        !brokeLine && cStart >= nEnd && !ctx.source.slice(nEnd, cStart).includes("\n");
      if (onSameLine) {
        parts.push(" ", printCommentNode(c, ctx));
        if (c.type === "CommentLine") {
          brokeLine = true;
        }
      } else {
        parts.push(hardline, printCommentNode(c, ctx));
        brokeLine = true;
      }
    }
  }
}

/** Statements closed by their own brace: a `;` after them would be a statement of its own. */
function isClosedByBrace(node: t.Statement): boolean {
  return (
    node.type === "BlockStatement" ||
    node.type === "FunctionDeclaration" ||
    node.type === "ClassDeclaration" ||
    node.type === "SwitchStatement" ||
    node.type === "TryStatement" ||
    node.type === "TSInterfaceDeclaration" ||
    node.type === "TSEnumDeclaration" ||
    node.type === "TSModuleDeclaration" ||
    node.type === "EmptyStatement"
  );
}

export function statementEndsWithSemicolon(node: t.Statement, ctx: JsPrintContext): boolean {
  if (isClosedByBrace(node)) {
    return true;
  }
  if (node.type === "IfStatement") {
    return statementEndsWithSemicolon(node.alternate ?? node.consequent, ctx);
  }
  if (
    node.type === "WhileStatement" ||
    node.type === "ForStatement" ||
    node.type === "ForInStatement" ||
    node.type === "ForOfStatement" ||
    node.type === "LabeledStatement" ||
    node.type === "WithStatement"
  ) {
    return statementEndsWithSemicolon(node.body, ctx);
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

/** Prints a run of imports in sorted order, keeping pinned and footer comments where they are. */
function printSortedImports(
  run: readonly t.ImportDeclaration[],
  pinned: number,
  parts: Doc[],
  ctx: JsPrintContext
): boolean {
  const first = run[0]!;
  const leading = ctx.attachments.leading.get(first) ?? [];
  for (let i = 0; i < pinned; i++) {
    const comment = leading[i]!;
    const nextLine = leading[i + 1]?.loc?.start.line ?? first.loc?.start.line;
    parts.push(printCommentNode(comment, ctx), hardline, ...blankLinesAfter(comment, nextLine, ctx));
  }

  const sorted = sortImportDeclarations(run);
  // What follows the run may rely on the semicolon that ended it, whichever import is last now.
  const lastHasSemi = statementEndsWithSemicolon(sorted.at(-1)!, ctx);
  const addSemi = !lastHasSemi && statementEndsWithSemicolon(run.at(-1)!, ctx);
  const footer: Doc[] = [];
  sorted.forEach((node, i) => {
    if (i > 0) {
      parts.push(hardline);
      if (importGroup(node) !== importGroup(sorted[i - 1]!)) {
        parts.push(hardline);
      }
    }
    const trailing = ctx.attachments.trailing.get(node) ?? [];
    parts.push(
      withComments(node, printSingleStatement(node, ctx)!, ctx, {
        skipTrailing: true,
        printedLeading: node === first ? pinned : 0
      })
    );
    if (addSemi && i === sorted.length - 1) {
      parts.push(";");
    }
    let previousLine = node.loc?.end.line;
    for (const comment of trailing) {
      const line = comment.loc?.start.line;
      if (line === node.loc?.end.line) {
        const text = [" ", printCommentNode(comment, ctx)];
        parts.push(comment.type === "CommentLine" ? [lineSuffix(text), breakParent] : text);
      } else {
        // Only the last statement owns a comment on a later line: it closes the file, not that import.
        const blank = previousLine !== undefined && line !== undefined && line - previousLine > 1;
        footer.push(hardline, blank && ctx.config.maxBlankLines > 0 ? hardline : "", printCommentNode(comment, ctx));
      }
      previousLine = comment.loc?.end.line;
    }
  });
  parts.push(...footer);
  return lastHasSemi || addSemi;
}

export function printStatementSequence(
  stmts: readonly t.Statement[],
  ctx: JsPrintContext,
  options?: {
    readonly containerStartLine?: number | undefined;
    readonly containerEndLine?: number | undefined;
    readonly containerStartOffset?: number | null | undefined;
    readonly containerEndOffset?: number | null | undefined;
    readonly initialPrevHasSemi?: boolean | undefined;
    readonly isProgram?: boolean | undefined;
  }
): Doc[] {
  const ignoreSpans = collectIgnoreRanges(ctx.comments, stmts, {
    start: options?.containerStartOffset,
    end: options?.containerEndOffset
  });
  const parts: Doc[] = [];
  let prevNode: t.Statement | undefined;
  let prevHasSemi = options?.initialPrevHasSemi ?? true;
  let pendingBreakAfterSuppressed = false;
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
      } else if (pendingBreakAfterSuppressed) {
        parts.push(hardline);
      }
      pendingBreakAfterSuppressed = false;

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
      parts.push(needsGuard(sliceText[0], prevHasSemi) ? ";" : "", verbatim(sliceText));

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
        printTrailingCommentsWithNewlines(n, parts, ctx);
      }

      prevNode = lastNode;
      prevHasSemi = sliceText.trimEnd().endsWith(";") || isClosedByBrace(lastNode);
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
              pendingBreakAfterSuppressed = true;
            }
          }
        }
      }
      continue;
    }

    const rawNodeStart = stmt.start ?? 0;
    const rawNodeEnd = stmt.end ?? rawNodeStart;

    if (options?.isProgram && ctx.config.sortImports && isSortableImport(stmt, ctx)) {
      const pinned = pinnedCommentCount(stmt, ctx, idx === 1);
      const run = [stmt];
      while (idx < stmts.length && !ignoreSpans.some((s) => s.startIndex === idx)) {
        const next = stmts[idx]!;
        if (!isSortableImport(next, ctx) || pinnedCommentCount(next, ctx, false) > 0) {
          break;
        }
        run.push(next);
        idx++;
      }
      if (prevNode) {
        parts.push(hardline);
        const gap = getLeadingLineOffset(stmt, ctx) - getTrailingLineOffset(prevNode, ctx);
        parts.push(...Array<Doc>(Math.max(0, Math.min(gap - 1, ctx.config.maxBlankLines))).fill(hardline));
      } else if (pendingBreakAfterSuppressed) {
        parts.push(hardline);
      }
      pendingBreakAfterSuppressed = false;
      prevHasSemi = printSortedImports(run, pinned, parts, ctx);
      prevNode = run.at(-1)!;
      continue;
    }

    if (isNodeIgnored(stmt, ctx.attachments)) {
      if (prevNode) {
        parts.push(hardline);
        const gap = getLeadingLineOffset(stmt, ctx) - getTrailingLineOffset(prevNode, ctx);
        if (gap > 1) {
          parts.push(hardline);
        }
      } else if (pendingBreakAfterSuppressed) {
        parts.push(hardline);
      }
      pendingBreakAfterSuppressed = false;
      const leading = ctx.attachments.leading.get(stmt) ?? [];
      for (const c of leading) {
        if (!ctx.tracker.hasPrinted(c.id)) {
          parts.push(printCommentNode(c, ctx), hardline);
        }
      }
      ctx.tracker.markRangePrinted(ctx.comments, rawNodeStart, rawNodeEnd);
      parts.push(needsGuard(ctx.source[rawNodeStart], prevHasSemi) ? ";" : "");
      parts.push(verbatim(ctx.source.slice(rawNodeStart, rawNodeEnd)));
      printTrailingCommentsWithNewlines(stmt, parts, ctx);
      prevNode = stmt;
      prevHasSemi = ctx.source.slice(rawNodeStart, rawNodeEnd).trimEnd().endsWith(";") || isClosedByBrace(stmt);
      continue;
    }

    const stmtCoreDoc =
      printSingleStatement(stmt, ctx) ??
      ctx.printTsNode(stmt) ??
      printVerbatimStatementFallback(stmt, ctx);
    const firstChar = extractFirstDocChar(stmtCoreDoc);
    const needsDefensiveSemi = needsGuard(firstChar, prevHasSemi);

    const wrappedDoc = withComments(
      stmt,
      needsDefensiveSemi ? [";", stmtCoreDoc] : stmtCoreDoc,
      ctx
    );

    if (!prevNode) {
      if (pendingBreakAfterSuppressed) {
        parts.push(hardline);
        pendingBreakAfterSuppressed = false;
      } else if (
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
      pendingBreakAfterSuppressed = false;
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

  const lastDirective =
    program.directives.length > 0 ? program.directives[program.directives.length - 1]! : undefined;
  const lastDirectiveHasSemi = lastDirective
    ? statementNeedsSemicolon(lastDirective as unknown as t.Statement, ctx)
    : true;

  for (let i = 0; i < program.directives.length; i++) {
    const dir = program.directives[i]!;
    if (i > 0) {
      parts.push(hardline);
    }
    parts.push(printDirective(dir, ctx));
  }

  const bodyDocs = printStatementSequence(program.body, ctx, {
    containerStartOffset: program.start,
    containerEndOffset: program.end,
    initialPrevHasSemi: lastDirectiveHasSemi,
    isProgram: true
  });

  if (lastDirective && bodyDocs.length > 0) {
    parts.push(hardline);
    const firstStmt = program.body[0];
    if (firstStmt) {
      const gap = getLeadingLineOffset(firstStmt, ctx) - getTrailingLineOffset(lastDirective, ctx);
      if (gap > 1 && ctx.config.maxBlankLines > 0) {
        parts.push(hardline);
      }
    }
  }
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
  const lastDirective =
    block.directives.length > 0 ? block.directives[block.directives.length - 1]! : undefined;
  const lastDirectiveHasSemi = lastDirective
    ? statementNeedsSemicolon(lastDirective as unknown as t.Statement, ctx)
    : true;

  if (block.directives.length > 0) {
    innerParts.push(join(hardline, block.directives.map((dir) => printDirective(dir, ctx))));
  }

  const bodyDocs = printStatementSequence(block.body, ctx, {
    containerStartLine: block.loc?.start.line,
    containerEndLine: block.loc?.end.line,
    containerStartOffset: block.start,
    containerEndOffset: block.end,
    initialPrevHasSemi: lastDirectiveHasSemi
  });

  if (lastDirective && bodyDocs.length > 0) {
    innerParts.push(hardline);
    const firstStmt = block.body[0];
    if (firstStmt) {
      const gap = getLeadingLineOffset(firstStmt, ctx) - getTrailingLineOffset(lastDirective, ctx);
      if (gap > 1 && ctx.config.maxBlankLines > 0) {
        innerParts.push(hardline);
      }
    }
  }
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
    const lastDirective =
      body.directives.length > 0 ? body.directives[body.directives.length - 1]! : undefined;
    const lastDirectiveHasSemi = lastDirective
      ? statementNeedsSemicolon(lastDirective as unknown as t.Statement, ctx)
      : true;
    const dirDocs = body.directives.map((dir) => printDirective(dir, ctx));
    const bodyDocs = printStatementSequence(body.body, ctx, {
      containerStartLine: body.loc?.start.line,
      containerEndLine: body.loc?.end.line,
      containerStartOffset: body.start,
      containerEndOffset: body.end,
      initialPrevHasSemi: lastDirectiveHasSemi
    });
    if (dirDocs.length > 0) {
      innerParts.push(join(hardline, dirDocs));
      if (bodyDocs.length > 0) {
        innerParts.push(hardline);
        const firstStmt = body.body[0];
        if (firstStmt && lastDirective) {
          const gap = getLeadingLineOffset(firstStmt, ctx) - getTrailingLineOffset(lastDirective, ctx);
          if (gap > 1 && ctx.config.maxBlankLines > 0) {
            innerParts.push(hardline);
          }
        }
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

function formatExportNameDoc(node: t.Identifier | t.StringLiteral, ctx: JsPrintContext): Doc {
  return withComments(node, formatExportName(node, ctx), ctx);
}

function formatExportName(node: t.Identifier | t.StringLiteral, ctx: JsPrintContext): string {
  return node.type === "Identifier" ? node.name : formatStringLiteral(
    (node.extra as { raw?: string } | undefined)?.raw,
    node.value,
    ctx.resolvedQuotes.jsImports
  );
}

function printSpecifierNames(
  first: t.Identifier | t.StringLiteral,
  second: t.Identifier | t.StringLiteral,
  ctx: JsPrintContext
): Doc {
  const sameName = (first.type === "Identifier" && second.type === "Identifier" && first.name === second.name) ||
    (first.type === "StringLiteral" && second.type === "StringLiteral" && first.value === second.value);
  if (sameName) {
    if (first === second) return formatExportNameDoc(first, ctx);
    if (first.start === second.start) {
      return withComments(second, formatExportNameDoc(first, ctx), ctx);
    }
    const hasComments = (name: t.Node): boolean =>
      Boolean(ctx.attachments.leading.get(name)?.length || ctx.attachments.trailing.get(name)?.length);
    if (!hasComments(first) && !hasComments(second)) return formatExportName(first, ctx);
  }
  return [
    formatExportNameDoc(first, ctx),
    hasTrailingLineComment(first, ctx) ? [lineSuffixBoundary, "as "] : " as ",
    formatExportNameDoc(second, ctx)
  ];
}

function printClassWithDecoratorsBeforeExport(
  stmt: t.ExportNamedDeclaration | t.ExportDefaultDeclaration,
  prefix: string,
  ctx: JsPrintContext
): Doc | undefined {
  const declaration = stmt.declaration;
  if (declaration?.type !== "ClassDeclaration" || !declaration.decorators?.length) return undefined;
  const decorators = declaration.decorators;
  const beforeDecorator = ctx.source.slice(stmt.start ?? 0, decorators[0]!.start ?? 0);
  if (beforeDecorator.trimStart().startsWith("export")) return undefined;
  return [
    ...decorators.map((dec) =>
      [withComments(dec, ["@", ctx.printNode(dec.expression, dec)], ctx), hardline] as const
    ),
    prefix,
    withComments(declaration, printClassLike(declaration, ctx, { skipDecorators: true }), ctx)
  ];
}

function hasTrailingLineComment(node: t.Node | null | undefined, ctx: JsPrintContext): boolean {
  return Boolean(node && ctx.attachments.trailing.get(node)?.some((c) => c.type === "CommentLine"));
}

export function hasLeadingLineBreakComment(node: t.Node, ctx: JsPrintContext): boolean {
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
        ? ctx.printNode(attr.key, attr)
        : withComments(
            attr.key,
            formatStringLiteral(
              (attr.key.extra as { raw?: string } | undefined)?.raw,
              attr.key.value,
              ctx.resolvedQuotes.jsImports
            ),
            ctx
          );
    const valDoc = withComments(
      attr.value,
      formatStringLiteral(
        (attr.value.extra as { raw?: string } | undefined)?.raw,
        attr.value.value,
        ctx.resolvedQuotes.jsImports
      ),
      ctx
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
      const isForInit = parent?.type === "ForStatement" && key === "init";
      const isForClause =
        isForInit ||
        ((parent?.type === "ForInStatement" || parent?.type === "ForOfStatement") && key === "left");
      const decls = stmt.declarations.map((d) => ctx.printNode(d, stmt));
      const declarePrefix = stmt.declare ? "declare " : "";
      // Declarators share a line unless the source split them; continuation lines are indented.
      const rest: Doc[] = [];
      for (let i = 1; i < decls.length; i++) {
        const prevEnd = stmt.declarations[i - 1]!.end ?? 0;
        const curStart = stmt.declarations[i]!.start ?? 0;
        const split = !isForClause && hasLineBreakBetween(ctx.source, prevEnd, curStart);
        rest.push(",", split ? hardline : " ", decls[i]!);
      }
      return concat([
        declarePrefix,
        stmt.kind,
        " ",
        decls[0] ?? "",
        rest.length > 0 ? indent(concat(rest)) : "",
        isForClause ? "" : semi
      ]);
    }

    case "ReturnStatement": {
      if (!stmt.argument) {
        const danglingComments = ctx.attachments.dangling.get(stmt);
        const hasLineComment =
          danglingComments?.some((c) => c.type === "CommentLine" || c.value.includes("\n")) ??
          false;
        const dangling = printDanglingComments(stmt, ctx, { inline: !hasLineComment });
        if (dangling.length > 0) {
          return hasLineComment
            ? concat(["return", semi, " ", ...dangling])
            : concat(["return ", ...dangling, semi]);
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
      return concat([stmt.label ? ["break ", ctx.printNode(stmt.label, stmt)] : "break", semi]);

    case "ContinueStatement":
      return concat([
        stmt.label ? ["continue ", ctx.printNode(stmt.label, stmt)] : "continue",
        semi
      ]);

    case "DebuggerStatement":
      return concat(["debugger", semi]);

    case "EmptyStatement":
      return ";";

    case "IfStatement": {
      const consequentHasTrailingLineComment = hasTrailingLineComment(stmt.consequent, ctx);
      const parts: Doc[] = [
        "if (",
        ctx.printNode(stmt.test, stmt, "test"),
        lineSuffixBoundary,
        ")",
        stmt.consequent.type === "BlockStatement"
          ? printBodyWithBraces(stmt.consequent, ctx)
          : indent([hardline, ctx.printNode(stmt.consequent, stmt, "consequent")])
      ];
      if (stmt.alternate) {
        const elseSep =
          stmt.consequent.type !== "BlockStatement" ||
          consequentHasTrailingLineComment ||
          ctx.config.placeOpenBraceOnNewLine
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
        lineSuffixBoundary,
        ")",
        stmt.body.type === "EmptyStatement"
          ? withComments(stmt.body, ";", ctx)
          : stmt.body.type === "BlockStatement"
            ? printBodyWithBraces(stmt.body, ctx)
            : indent([hardline, ctx.printNode(stmt.body, stmt, "body")])
      ]);

    case "DoWhileStatement":
      return concat([
        "do",
        printBodyWithBraces(stmt.body, ctx),
        stmt.body.type !== "BlockStatement" ||
        ctx.config.placeOpenBraceOnNewLine ||
        hasTrailingLineComment(stmt.body, ctx)
          ? hardline
          : " ",
        "while (",
        ctx.printNode(stmt.test, stmt, "test"),
        lineSuffixBoundary,
        ")",
        semi
      ]);

    case "ForStatement": {
      const dangling = ctx.attachments.dangling.get(stmt) ?? [];
      let initSlot: Doc = stmt.init ? ctx.printNode(stmt.init, stmt, "init") : "";
      let testSlot: Doc = stmt.test ? ctx.printNode(stmt.test, stmt, "test") : "";
      let updateSlot: Doc = stmt.update ? ctx.printNode(stmt.update, stmt, "update") : "";
      if (dangling.length > 0) {
        const startOff = stmt.start ?? 0;
        const bodyStart = stmt.body.start ?? stmt.end ?? startOff;
        const headerSlice = ctx.source.slice(startOff, bodyStart);
        const firstSemiRel = headerSlice.indexOf(";");
        const secondSemiRel = firstSemiRel >= 0 ? headerSlice.indexOf(";", firstSemiRel + 1) : -1;
        const semi1 = firstSemiRel >= 0 ? startOff + firstSemiRel : bodyStart;
        const semi2 = secondSemiRel >= 0 ? startOff + secondSemiRel : bodyStart;
        const initComments: Doc[] = [];
        const testComments: Doc[] = [];
        const updateComments: Doc[] = [];
        for (const c of dangling) {
          const cDoc = printCommentNode(c, ctx);
          const cStart = c.start ?? 0;
          if (cStart < semi1) initComments.push(cDoc);
          else if (cStart < semi2) testComments.push(cDoc);
          else updateComments.push(cDoc);
        }
        if (initComments.length > 0) initSlot = concat([initSlot, ...join(" ", initComments)]);
        if (testComments.length > 0) testSlot = concat([testSlot, ...join(" ", testComments)]);
        if (updateComments.length > 0) updateSlot = concat([updateSlot, ...join(" ", updateComments)]);
      }
      return concat([
        "for (",
        initSlot,
        "; ",
        testSlot,
        "; ",
        updateSlot,
        ")",
        stmt.body.type === "EmptyStatement"
          ? withComments(stmt.body, ";", ctx)
          : printBodyWithBraces(stmt.body, ctx)
      ]);
    }

    case "ForInStatement":
      return concat([
        "for (",
        ctx.printNode(stmt.left, stmt, "left"),
        " in ",
        ctx.printNode(stmt.right, stmt, "right"),
        ")",
        stmt.body.type === "EmptyStatement"
          ? withComments(stmt.body, ";", ctx)
          : printBodyWithBraces(stmt.body, ctx)
      ]);

    case "ForOfStatement":
      return concat([
        stmt.await ? "for await (" : "for (",
        ctx.printNode(stmt.left, stmt, "left"),
        " of ",
        ctx.printNode(stmt.right, stmt, "right"),
        ")",
        stmt.body.type === "EmptyStatement"
          ? withComments(stmt.body, ";", ctx)
          : printBodyWithBraces(stmt.body, ctx)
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
            ? indent([
                hardline,
                ...printStatementSequence(c.consequent, ctx, {
                  containerStartOffset: c.start,
                  containerEndOffset: c.end
                })
              ])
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
        lineSuffixBoundary,
        ")",
        printBlockOpen(ctx),
        bodyParts,
        "}"
      ]);
    }

    case "LabeledStatement":
      return concat([ctx.printNode(stmt.label, stmt), ": ", ctx.printNode(stmt.body, stmt, "body")]);

    case "WithStatement":
      return concat([
        "with (",
        ctx.printNode(stmt.object, stmt, "object"),
        ")",
        stmt.body.type === "EmptyStatement"
          ? withComments(stmt.body, ";", ctx)
          : printBodyWithBraces(stmt.body, ctx)
      ]);

    case "FunctionDeclaration": {
      const parts: Doc[] = [];
      if (stmt.declare) parts.push("declare ");
      if (stmt.async) parts.push("async ");
      parts.push("function");
      if (stmt.generator) parts.push("*");
      if (stmt.id) parts.push(" ", ctx.printNode(stmt.id, stmt));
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
        const danglingComments = ctx.attachments.dangling.get(stmt);
        const hasLineBreakDangling =
          danglingComments?.some((c) => c.type === "CommentLine" || c.value.includes("\n")) ??
          false;
        const dangling = printDanglingComments(stmt, ctx, { inline: !hasLineBreakDangling });
        const hasBracesInSource = ctx.source
          .slice(stmt.start ?? 0, stmt.source.start ?? stmt.end ?? 0)
          .includes("{");
        if (dangling.length > 0) {
          if (hasLineBreakDangling) {
            parts.push(concat(["{", indent([hardline, ...dangling]), hardline, "} from "]));
          } else {
            const pad = ctx.config.bracketSpacing ? " " : "";
            parts.push(concat(["{", pad, ...dangling, pad, "} from "]));
          }
        } else if (hasBracesInSource) {
          parts.push("{} from ");
        }
      } else {
        const defaults = stmt.specifiers.filter((s) => s.type === "ImportDefaultSpecifier");
        const namespaces = stmt.specifiers.filter((s) => s.type === "ImportNamespaceSpecifier");
        const named = stmt.specifiers.filter((s) => s.type === "ImportSpecifier");
        // Positions drive the layout, so the list keeps its slots and only what is printed in them moves.
        const order = ctx.config.sortImports ? sortImportSpecifiers(named) : named;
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
                printItem: (_, i) => {
                  const s = order[i]!;
                  const typePrefix = s.importKind === "type" ? "type " : "";
                  return withComments(s, [typePrefix, printSpecifierNames(s.imported, s.local, ctx)], ctx);
                }
              },
              ctx
            )
          );
        }
        parts.push(join(", ", segs), " from ");
      }
      parts.push(
        withComments(
          stmt.source,
          formatStringLiteral(
            (stmt.source.extra as { raw?: string } | undefined)?.raw,
            stmt.source.value,
            ctx.resolvedQuotes.jsImports
          ),
          ctx
        ),
        printImportAttributes(stmt.attributes, ctx),
        semi
      );
      return concat(parts);
    }

    case "ExportNamedDeclaration": {
      const parts: Doc[] = [];
      if (stmt.declaration) {
        return printClassWithDecoratorsBeforeExport(stmt, "export ", ctx) ??
          concat(["export ", ctx.printNode(stmt.declaration, stmt)]);
      }
      parts.push("export ");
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
          segs.push(withComments(d, ctx.printNode(d.exported, d), ctx));
        }
        for (const ns of nsSpecs) {
          const exportedDoc = formatExportNameDoc(
            ns.exported as t.Identifier | t.StringLiteral,
            ctx
          );
          segs.push(withComments(ns, concat(["* as ", exportedDoc]), ctx));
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
                  return withComments(
                    s,
                    [typePrefix, printSpecifierNames(s.local, s.exported, ctx)],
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
          withComments(
            stmt.source,
            formatStringLiteral(
              (stmt.source.extra as { raw?: string } | undefined)?.raw,
              stmt.source.value,
              ctx.resolvedQuotes.jsImports
            ),
            ctx
          ),
          printImportAttributes(stmt.attributes, ctx)
        );
      }
      parts.push(semi);
      return concat(parts);
    }

    case "ExportDefaultDeclaration":
      return printClassWithDecoratorsBeforeExport(stmt, "export default ", ctx) ?? concat([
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
        withComments(
          stmt.source,
          formatStringLiteral(
            (stmt.source.extra as { raw?: string } | undefined)?.raw,
            stmt.source.value,
            ctx.resolvedQuotes.jsImports
          ),
          ctx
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
  ctx: JsPrintContext,
  options?: { readonly skipDecorators?: boolean }
): Doc {
  const parts: Doc[] = [];
  if (!options?.skipDecorators && node.decorators && node.decorators.length > 0) {
    for (const dec of node.decorators) {
      parts.push(withComments(dec, ["@", ctx.printNode(dec.expression, dec)], ctx), hardline);
    }
  }
  if (node.type === "ClassDeclaration" && node.declare) parts.push("declare ");
  if ("abstract" in node && node.abstract) parts.push("abstract ");
  parts.push("class");
  if (node.id) parts.push(" ", ctx.printNode(node.id, node));
  if (node.typeParameters) parts.push(ctx.printNode(node.typeParameters, node));
  if (node.superClass) {
    parts.push(" extends ", ctx.printNode(node.superClass, node, "superClass"));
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
  const openSep: Doc = ctx.config.placeOpenBraceOnNewLine ? hardline : " ";
  if (members.length === 0 && dangling.length === 0) {
    parts.push(openSep, withComments(body, "{}", ctx));
    return concat(parts);
  }

  const ignoreSpans = collectIgnoreRanges(ctx.comments, members, {
    start: body.start,
    end: body.end
  });
  const memberParts: Doc[] = [];
  let prevMember: t.Node | undefined;
  let prevHasSemi = true;
  let idx = 0;

  while (idx < members.length) {
    const span = ignoreSpans.find((s) => s.startIndex === idx);
    if (span) {
      const firstNode = members[span.startIndex]!;
      const lastNode = members[span.endIndex]!;
      const rawStart = firstNode.start ?? 0;
      const rawEnd = lastNode.end ?? rawStart;

      if (prevMember) {
        memberParts.push(hardline);
        const gap = getLeadingLineOffset(firstNode, ctx) - getTrailingLineOffset(prevMember, ctx);
        if (gap > 1) {
          const extraBlanks = Math.min(gap - 1, ctx.config.maxBlankLines);
          for (let b = 0; b < extraBlanks; b++) memberParts.push(hardline);
        }
      }

      const leadingFirst = ctx.attachments.leading.get(firstNode);
      if (leadingFirst) {
        for (const c of leadingFirst) {
          if (!ctx.tracker.hasPrinted(c.id)) {
            memberParts.push(printCommentNode(c, ctx), hardline);
          }
        }
      }
      ctx.tracker.markRangePrinted(ctx.comments, rawStart, rawEnd);
      const sliceText = ctx.source.slice(rawStart, rawEnd);
      memberParts.push(verbatim(sliceText));
      for (let k = span.startIndex; k <= span.endIndex; k++) {
        const n = members[k]!;
        if (k > span.startIndex) {
          for (const c of ctx.attachments.leading.get(n) ?? []) {
            if (!ctx.tracker.hasPrinted(c.id)) ctx.tracker.markPrinted(c.id);
          }
        }
        printTrailingCommentsWithNewlines(n, memberParts, ctx);
      }
      prevMember = lastNode;
      prevHasSemi = sliceText.trimEnd().endsWith(";");
      idx = span.endIndex + 1;
      continue;
    }

    const member = members[idx]!;
    idx++;

    if (isNodeIgnored(member, ctx.attachments)) {
      if (prevMember) {
        memberParts.push(hardline);
        const gap = getLeadingLineOffset(member, ctx) - getTrailingLineOffset(prevMember, ctx);
        if (gap > 1) {
          const extraBlanks = Math.min(gap - 1, ctx.config.maxBlankLines);
          for (let b = 0; b < extraBlanks; b++) memberParts.push(hardline);
        }
      }
      for (const c of ctx.attachments.leading.get(member) ?? []) {
        if (!ctx.tracker.hasPrinted(c.id)) {
          memberParts.push(printCommentNode(c, ctx), hardline);
        }
      }
      const rawStart = member.start ?? 0;
      const rawEnd = member.end ?? rawStart;
      ctx.tracker.markRangePrinted(ctx.comments, rawStart, rawEnd);
      const sliceText = ctx.source.slice(rawStart, rawEnd);
      memberParts.push(verbatim(sliceText));
      printTrailingCommentsWithNewlines(member, memberParts, ctx);
      prevMember = member;
      prevHasSemi = sliceText.trimEnd().endsWith(";");
      continue;
    }

    if (!prevMember) {
      if (ctx.config.preserveEdgeBlankLines && body.loc) {
        const gapFromBrace = getLeadingLineOffset(member, ctx) - body.loc.start.line;
        if (gapFromBrace > 1) {
          memberParts.push(hardline);
        }
      }
    } else {
      memberParts.push(hardline);
      const gap = getLeadingLineOffset(member, ctx) - getTrailingLineOffset(prevMember, ctx);
      if (gap > 1) {
        const extraBlanks = Math.min(gap - 1, ctx.config.maxBlankLines);
        for (let b = 0; b < extraBlanks; b++) memberParts.push(hardline);
      }
    }

    const memberCoreDoc = ctx.printClassMemberCore(member, body);
    const firstChar = extractFirstDocChar(memberCoreDoc);
    const needsSemi = !prevHasSemi && (firstChar === "[" || firstChar === "*");
    memberParts.push(withComments(member, needsSemi ? [";", memberCoreDoc] : memberCoreDoc, ctx));

    prevMember = member;
    if (
      member.type === "ClassProperty" ||
      member.type === "ClassPrivateProperty" ||
      member.type === "ClassAccessorProperty" ||
      member.type === "TSDeclareMethod"
    ) {
      prevHasSemi = statementNeedsSemicolon(member, ctx);
    } else {
      prevHasSemi = true;
    }
  }

  if (prevMember && ctx.config.preserveEdgeBlankLines && body.loc) {
    const gapToBrace = body.loc.end.line - getTrailingLineOffset(prevMember, ctx);
    if (gapToBrace > 1) {
      memberParts.push(hardline);
    }
  }

  if (dangling.length > 0) {
    if (memberParts.length > 0) {
      memberParts.push(hardline);
    }
    memberParts.push(...dangling);
  }

  const blockDoc = concat(["{", indent([hardline, ...memberParts]), hardline, "}"]);
  parts.push(openSep, withComments(body, blockDoc, ctx));
  return concat(parts);
}

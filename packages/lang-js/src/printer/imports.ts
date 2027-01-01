import type * as t from "@babel/types";
import { isIgnoreEndComment, isIgnoreStartComment, isNodeIgnored } from "../ignore.js";
import type { AttachedComment } from "../parser.js";
import type { JsPrintContext } from "./context.js";

/** Imports of the project itself: relative and absolute paths, `#` subpaths and the `@/` and `~/` aliases. */
const PROJECT_IMPORT = /^(?:\.|\/|#|@\/|~\/)/;

const STYLE_PATH = /\.(?:css|scss|sass|less)$/i;

/** A style sheet imported for its effect, such as `import "./x.css"`. */
function isStyleImport(node: t.ImportDeclaration): boolean {
  return node.specifiers.length === 0 && STYLE_PATH.test(node.source.value);
}

/** Comments that apply to the whole file or to a range of lines, so they cannot follow one import. */
const PINNED_COMMENT =
  /^\/\s*<(?:reference|amd)|@(?:ts-check|ts-nocheck|license|preserve|copyright|flow|jsx\w*|jest-environment|vitest-environment|fileoverview)\b|^\s*eslint-(?:disable|enable)(?!-next-line|-line)\b|copyright|SPDX-License-Identifier/i;
const NEXT_LINE_DIRECTIVE = /@ts-ignore|@ts-expect-error|-next-line/;

/** An import with no bindings (`import "x"`) runs code for its effect, so its position is part of the program. */
export function isSortableImport(stmt: t.Statement, ctx: JsPrintContext): stmt is t.ImportDeclaration {
  return (
    stmt.type === "ImportDeclaration" &&
    (stmt.specifiers.length > 0 || (ctx.config.sortImportsPastStyles && isStyleImport(stmt))) &&
    !isNodeIgnored(stmt, ctx.attachments)
  );
}

/** How many of the leading comments stay where they are instead of moving with the import. */
export function pinnedCommentCount(node: t.ImportDeclaration, ctx: JsPrintContext, startsFile: boolean): number {
  const leading: readonly AttachedComment[] = ctx.attachments.leading.get(node) ?? [];
  const keepsBlankLines = ctx.config.maxBlankLines > 0;
  let count = 0;
  for (let i = 0; i < leading.length; i++) {
    const comment = leading[i]!;
    const nextLine = leading[i + 1]?.loc?.start.line ?? node.loc?.start.line ?? 0;
    const detached = keepsBlankLines && nextLine - (comment.loc?.end.line ?? nextLine) > 1;
    // Without blank lines nothing tells a file header apart, so the first comments of the file stay.
    const header = !keepsBlankLines && startsFile && !NEXT_LINE_DIRECTIVE.test(comment.value);
    if (
      detached ||
      header ||
      PINNED_COMMENT.test(comment.value) ||
      isIgnoreStartComment(comment) ||
      isIgnoreEndComment(comment)
    ) {
      count = i + 1;
    }
  }
  return count;
}

export function importGroup(node: t.ImportDeclaration): number {
  // A style sheet from a package stays with the project's, so that styles keep their order.
  return isStyleImport(node) || PROJECT_IMPORT.test(node.source.value) ? 1 : 0;
}

// Plain code-unit order, ignoring case first: the result must not depend on the machine's locale.
function compareText(a: string, b: string): number {
  const x = a.toLowerCase();
  const y = b.toLowerCase();
  if (x !== y) {
    return x < y ? -1 : 1;
  }
  return a === b ? 0 : a < b ? -1 : 1;
}

const byPath = (a: t.ImportDeclaration, b: t.ImportDeclaration): number =>
  compareText(a.source.value, b.source.value);

export function sortImportDeclarations(imports: readonly t.ImportDeclaration[]): t.ImportDeclaration[] {
  const sorted = imports.filter((node) => importGroup(node) === 0).sort(byPath);
  // Style imports hold their order, and no project import crosses one: that could change which CSS wins.
  let between: t.ImportDeclaration[] = [];
  for (const node of imports) {
    if (isStyleImport(node)) {
      sorted.push(...between.sort(byPath), node);
      between = [];
    } else if (importGroup(node) === 1) {
      between.push(node);
    }
  }
  sorted.push(...between.sort(byPath));
  return sorted;
}

export function sortImportSpecifiers(specifiers: readonly t.ImportSpecifier[]): t.ImportSpecifier[] {
  const name = (s: t.ImportSpecifier): string =>
    s.imported.type === "Identifier" ? s.imported.name : s.imported.value;
  return [...specifiers].sort((a, b) => compareText(name(a), name(b)));
}

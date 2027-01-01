import { concat, hardline, join, verbatim, type Doc, type FormatContext } from "@the-zone-beautiful/core";
import { ignoredSassItems, sassHeadText, type SassAst } from "./parser.js";

export function printSassToDoc(ast: SassAst, ctx: FormatContext): { doc: Doc; printedCommentCount: number } {
  const { useTabs, tabWidth, maxBlankLines, preserveEdgeBlankLines, insertFinalNewline } = ctx.config;
  const unit = useTabs ? "\t" : " ".repeat(tabWidth);
  // Inside a statement, relative indentation is kept, in the character of the rest of the file.
  const relative = (rel: string, isComment: boolean): string => {
    if (rel === "" || rel[0] === unit[0]) {
      return rel;
    }
    // Sass copies part of a comment's indentation into the CSS, by count: swap one character for one.
    if (isComment) {
      return unit[0]!.repeat(rel.length);
    }
    return useTabs ? "\t".repeat(Math.ceil(rel.length / tabWidth)) : " ".repeat(rel.length * tabWidth);
  };
  // A verbatim newline survives the clean-up of blank lines at both ends of the file.
  const edge = (blanks: number): Doc[] =>
    preserveEdgeBlankLines ? Array<Doc>(Math.min(blanks, maxBlankLines)).fill(verbatim("\n")) : [];

  const ignored = ignoredSassItems(ast.items);
  const lines: Doc[] = [];
  ast.items.forEach((item, index) => {
    if (index > 0) {
      lines.push(...Array<Doc>(item.blankBefore).fill(""));
    }
    const indent = unit.repeat(item.depth);
    const asWritten = item.isComment || ignored[index]!;
    const texts = item.lines.map((line, n) =>
      line.text === ""
        ? ""
        : indent + relative(line.rel, item.isComment) + (n === 0 && !ignored[index] ? sassHeadText(ast.items, index) : line.text)
    );
    // One verbatim block, so that blank lines inside a comment are not clamped or dropped.
    lines.push(...(asWritten ? [verbatim(texts.join("\n"))] : texts));
  });
  // Without a final newline a blank last line would read as none on the next format.
  const trailing = insertFinalNewline ? ast.blankAfter : 0;
  const doc = concat([ast.bom, ...edge(ast.items[0]?.blankBefore ?? 0), ...join(hardline, lines), ...edge(trailing)]);
  return { doc, printedCommentCount: ast.commentCount };
}

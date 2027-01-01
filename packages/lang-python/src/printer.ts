import { concat, verbatim, type Doc, type FormatContext } from "@the-zone-beautiful/core";
import { blankLinesBefore } from "./blankLines.js";
import type { PythonAst } from "./parser.js";
import { layoutStatement } from "./continuation.js";
import { gapBetween } from "./spacing.js";

export function printPythonToDoc(ast: PythonAst, ctx: FormatContext): { doc: Doc; printedCommentCount: number } {
  const { useTabs, tabWidth, maxBlankLines, preserveEdgeBlankLines, trimTrailingWhitespace, insertFinalNewline } =
    ctx.config;
  const unit = useTabs ? "\t" : " ".repeat(tabWidth);
  const source = ctx.source.slice(ast.bom.length);
  const blank = (count: number): string[] => Array<string>(Math.min(count, maxBlankLines)).fill("");
  const out: string[] = [];
  let printedCommentCount = 0;
  const options = { maxBlankLines, preserveEdgeBlankLines, isStubFile: /\.pyi$/i.test(ctx.filePath ?? "") };

  ast.items.forEach((item, index) => {
    if (index > 0) {
      out.push(...Array<string>(blankLinesBefore(ast.items, index, options)).fill(""));
    } else if (preserveEdgeBlankLines) {
      out.push(...blank(item.blankBefore));
    }
    const base = unit.repeat(item.depth);
    const texts = layoutStatement(item, base, unit, (prev, next) =>
      gapBetween(prev, next, source.slice(prev.end, next.start))
    );
    item.lines.forEach((line, n) => {
      let text = texts[n]!;
      printedCommentCount += line.tokens.filter((token) => token.type === "comment").length;
      if (!trimTrailingWhitespace) {
        text += /^[ \t]*/.exec(source.slice(line.tokens.at(-1)!.end))![0];
      }
      out.push(...blank(line.blankBefore), text);
    });
  });

  // Without a final newline a blank last line would read as none on the next format.
  if (preserveEdgeBlankLines && insertFinalNewline) {
    out.push(...blank(ast.blankAfter));
  }
  // One verbatim block: blank lines and trailing spaces are settled here, and strings stay as written.
  const doc = out.length > 0 ? concat([verbatim(ast.bom + out.join("\n"))]) : concat([ast.bom]);
  return { doc, printedCommentCount };
}

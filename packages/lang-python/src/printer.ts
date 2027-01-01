import { concat, verbatim, type Doc, type FormatContext } from "@the-zone-beautiful/core";
import type { PythonAst } from "./parser.js";
import { gapBetween } from "./spacing.js";

export function printPythonToDoc(ast: PythonAst, ctx: FormatContext): { doc: Doc; printedCommentCount: number } {
  const { useTabs, tabWidth, maxBlankLines, preserveEdgeBlankLines, trimTrailingWhitespace, insertFinalNewline } =
    ctx.config;
  const unit = useTabs ? "\t" : " ".repeat(tabWidth);
  const source = ctx.source.slice(ast.bom.length);
  const blank = (count: number): string[] => Array<string>(Math.min(count, maxBlankLines)).fill("");
  const out: string[] = [];
  let printedCommentCount = 0;

  ast.items.forEach((item, index) => {
    out.push(...(index > 0 || preserveEdgeBlankLines ? blank(item.blankBefore) : []));
    const base = unit.repeat(item.depth);
    const first = item.lines[0]!.indent;
    item.lines.forEach((line, n) => {
      // Continuation lines keep their place relative to the first line.
      const indent = n > 0 && line.indent.startsWith(first) ? base + line.indent.slice(first.length) : base;
      let text = indent;
      line.tokens.forEach((token, t) => {
        if (t > 0) {
          const previous = line.tokens[t - 1]!;
          text += gapBetween(previous, token, source.slice(previous.end, token.start));
        }
        text += token.text;
        printedCommentCount += token.type === "comment" ? 1 : 0;
      });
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

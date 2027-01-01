import { concat, verbatim, type Doc, type FormatContext } from "@the-zone-beautiful/core";
import { blankLinesBefore } from "./blankLines.js";
import { ignoredItems } from "./ignore.js";
import type { PythonAst } from "./parser.js";
import { layoutStatement } from "./continuation.js";
import { gapBetween } from "./spacing.js";

export function printPythonToDoc(ast: PythonAst, ctx: FormatContext): { doc: Doc; printedCommentCount: number } {
  const { useTabs, tabWidth, maxBlankLines, preserveEdgeBlankLines, trimTrailingWhitespace, insertFinalNewline } =
    ctx.config;
  const unit = useTabs ? "\t" : " ".repeat(tabWidth);
  const source = ctx.source.slice(ast.bom.length);
  const blank = (count: number): string[] => Array<string>(Math.min(count, maxBlankLines)).fill("");
  // A form feed marks a page break, so the last blank line of the gap keeps it.
  const gap = (count: number, formFeed: boolean): string[] => {
    const lines = Array<string>(formFeed ? Math.max(count, 1) : count).fill("");
    if (formFeed) {
      lines[lines.length - 1] = "\f";
    }
    return lines;
  };
  const out: string[] = [];
  let printedCommentCount = 0;
  const ignored = ignoredItems(ast.items);
  const options = { maxBlankLines, preserveEdgeBlankLines, isStubFile: /\.pyi$/i.test(ctx.filePath ?? "") };

  ast.items.forEach((item, index) => {
    let count = 0;
    if (index > 0 && ignored[index] && ignored[index - 1]) {
      count = item.blankBefore;
    } else if (index > 0) {
      // Without the blank line a dangling backslash would join the next statement to this one.
      const dangling = ast.items[index - 1]!.lines.at(-1)!.tokens.at(-1)!.type === "line_continuation";
      count = Math.max(blankLinesBefore(ast.items, index, options), dangling ? 1 : 0);
    } else if (preserveEdgeBlankLines) {
      count = blank(item.blankBefore).length;
    }
    out.push(...gap(count, item.formFeed));
    const base = unit.repeat(item.depth);
    const kept = ignored[index]!;
    const first = item.lines[0]!.indent;
    const texts = kept
      ? item.lines.map((line, n) => {
          // As written, moved along with the first line.
          const indent = n === 0 ? base : line.indent.startsWith(first) ? base + line.indent.slice(first.length) : line.indent;
          return indent + source.slice(line.tokens[0]!.start, line.tokens.at(-1)!.end);
        })
      : layoutStatement(item, base, unit, (prev, next) => gapBetween(prev, next, source.slice(prev.end, next.start)));
    item.lines.forEach((line, n) => {
      let text = texts[n]!;
      printedCommentCount += line.tokens.filter((token) => token.type === "comment").length;
      if (!trimTrailingWhitespace) {
        text += /^[ \t]*/.exec(source.slice(line.tokens.at(-1)!.end))![0];
      }
      out.push(...(kept ? Array<string>(line.blankBefore).fill("") : blank(line.blankBefore)), text);
    });
  });

  // Without a final newline a blank last line would read as none on the next format.
  const trailing = preserveEdgeBlankLines && insertFinalNewline ? blank(ast.blankAfter).length : 0;
  out.push(...gap(trailing, ast.formFeedAfter));
  // One verbatim block: blank lines and trailing spaces are settled here, and strings stay as written.
  const doc = out.length > 0 ? concat([verbatim(ast.bom + out.join("\n"))]) : concat([ast.bom]);
  return { doc, printedCommentCount };
}

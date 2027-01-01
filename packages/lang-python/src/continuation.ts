import type { LogicalLine, PhysicalLine, Token } from "./parser.js";

const OPENING = new Set(["(", "[", "{"]);
const CLOSING = new Set([")", "]", "}"]);

/** Renders the lines of a statement: where each one starts, and the spacing inside it. */
export function layoutStatement(
  item: LogicalLine,
  base: string,
  unit: string,
  spaceBetween: (prev: Token, next: Token) => string
): string[] {
  const code = item.lines.flatMap((line) => line.tokens).filter((token) => token.type !== "comment");
  const isHeader = code.at(-1)?.type === ":";

  // Closing brackets that start a line: a header closed this way already stands apart from its body.
  const lineStarts = new Set(item.lines.map((line) => line.tokens[0]));
  const closedApart = new Set<Token>();
  const pairing: Token[] = [];
  for (const token of code) {
    if (OPENING.has(token.type)) {
      pairing.push(token);
    } else if (CLOSING.has(token.type)) {
      const opening = pairing.pop();
      if (opening && lineStarts.has(token)) {
        closedApart.add(opening);
      }
    }
  }

  const open: { content: string; opener: string }[] = [];
  const written = item.lines[0]!.indent;
  let continued = false;

  return item.lines.map((line: PhysicalLine, n) => {
    const head = line.tokens[0]!;
    let indent = base;
    if (open.length > 0) {
      const bracket = open.at(-1)!;
      indent = CLOSING.has(head.type) ? bracket.opener : bracket.content;
    } else if (n > 0 && continued && line.indent.startsWith(written)) {
      // After a backslash, lines keep their place relative to the first one.
      indent = base + line.indent.slice(written.length);
    }

    const last = line.tokens.filter((token) => token.type !== "comment" && token.type !== "line_continuation").at(-1);
    const hanging = last !== undefined && OPENING.has(last.type);
    const opened: { token: Token; column: number }[] = [];
    let text = indent;
    line.tokens.forEach((token, t) => {
      if (t > 0) {
        text += spaceBetween(line.tokens[t - 1]!, token);
      }
      text += token.text;
      if (OPENING.has(token.type)) {
        // The column is measured on the last output line, which a multi-line string may have started.
        opened.push({ token, column: text.length - (text.lastIndexOf("\n") + 1) });
      } else if (CLOSING.has(token.type)) {
        if (opened.length > 0) {
          opened.pop();
        } else {
          open.pop();
        }
      }
    });

    for (const { token, column } of opened) {
      const start = text.includes("\n") ? "" : indent;
      let content = hanging ? indent + unit : start + " ".repeat(column - start.length);
      if (isHeader && content === base + unit && !closedApart.has(token)) {
        content += unit;
      }
      open.push({ content, opener: indent });
    }
    continued = line.tokens.at(-1)!.type === "line_continuation";
    return text;
  });
}

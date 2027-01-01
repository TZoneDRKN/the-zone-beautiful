/**
 * A reader for the indented syntax that only knows its structure: statements, their nesting and the
 * lines that belong to them. What a line says is left as written.
 */

import { isCssIgnoreComment, isCssIgnoreEnd, isCssIgnoreStart } from "../css/ignore.js";

export interface SassLine {
  /** Indentation beyond that of the statement's first line. */
  readonly rel: string;
  /** Empty for a blank line. */
  readonly text: string;
}

export interface SassItem {
  readonly depth: number;
  readonly isComment: boolean;
  readonly blankBefore: number;
  /** The first line, then comment text, lines inside open brackets or after a trailing comma. */
  readonly lines: readonly SassLine[];
}

export interface SassAst {
  readonly bom: string;
  readonly items: readonly SassItem[];
  readonly blankAfter: number;
  readonly commentCount: number;
}

export class SassSyntaxError extends Error {
  readonly column = 1;
  constructor(
    message: string,
    readonly line: number
  ) {
    super(message);
    this.name = "SassSyntaxError";
  }
}

/** Counts the brackets a line leaves open, and whether it ends in a comma outside of them. */
function scanLine(text: string, open: number): { open: number; comma: boolean } {
  let quote = "";
  let last = "";
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (ch === "\\") {
      i++;
      last = ch;
      continue;
    }
    if (!quote) {
      // Inside brackets, `//` without a space before it belongs to a URL.
      if (ch === "/" && text[i + 1] === "/" && (open === 0 || /^$|\s/.test(text[i - 1] ?? ""))) {
        break;
      }
      if (ch === "/" && text[i + 1] === "*") {
        const end = text.indexOf("*/", i + 2);
        if (end === -1) {
          break;
        }
        i = end + 1;
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
      } else if ("([{".includes(ch)) {
        open++;
      } else if (")]}".includes(ch)) {
        open = Math.max(0, open - 1);
      }
    } else if (ch === quote) {
      quote = "";
    }
    if (ch !== " " && ch !== "\t") {
      last = ch;
    }
  }
  return { open, comma: open === 0 && last === "," };
}

export function parseSassSource(source: string): SassAst {
  const bom = source.startsWith("\uFEFF") ? "\uFEFF" : "";
  const rows = source.slice(bom.length).split(/\r\n|[\n\r\f]/);
  if (rows.at(-1) === "") {
    rows.pop();
  }

  const items: (SassItem & { lines: SassLine[] })[] = [];
  const levels = [0];
  let indentChar: string | undefined;
  let width = 0;
  let blanks = 0;
  let open = 0;
  let comma = false;

  rows.forEach((row, index) => {
    const indent = /^[ \t]*/.exec(row)![0];
    const text = row.slice(indent.length);
    if (text === "") {
      blanks++;
      return;
    }
    if (indent) {
      indentChar ??= indent[0]!;
      if (indent !== indentChar.repeat(indent.length)) {
        throw new SassSyntaxError("Indentation mixes tabs and spaces.", index + 1);
      }
    }

    let item = items.at(-1);
    // As in Sass, whatever is indented under a comment is part of it.
    if (item && (open > 0 || comma || (item.isComment && indent.length > width))) {
      for (; blanks > 0; blanks--) {
        item.lines.push({ rel: "", text: "" });
      }
      item.lines.push({ rel: indent.slice(width), text });
    } else {
      if (!item && indent) {
        throw new SassSyntaxError("The first line cannot be indented.", index + 1);
      }
      if (indent.length > levels.at(-1)!) {
        levels.push(indent.length);
      } else {
        while (indent.length < levels.at(-1)!) {
          levels.pop();
        }
        if (indent.length !== levels.at(-1)) {
          throw new SassSyntaxError("Indentation matches no open level.", index + 1);
        }
      }
      item = {
        depth: levels.length - 1,
        isComment: text.startsWith("//") || text.startsWith("/*"),
        blankBefore: blanks,
        lines: [{ rel: "", text }]
      };
      items.push(item);
      width = indent.length;
      blanks = 0;
    }
    if (!item.isComment) {
      ({ open, comma } = scanLine(text, open));
    }
  });

  if (open > 0) {
    throw new SassSyntaxError("A bracket is never closed.", rows.length);
  }
  return { bom, items, blankAfter: blanks, commentCount: items.filter((item) => item.isComment).length };
}

const commentBody = (item: SassItem): string =>
  item.lines[0]!.text.replace(/^\/[/*]/, "").replace(/\*\/\s*$/, "");

/** Which items `tzone-ignore` comments protect. */
export function ignoredSassItems(items: readonly SassItem[]): boolean[] {
  const ignored = items.map(() => false);
  let inRange = false;
  items.forEach((item, index) => {
    if (inRange) {
      ignored[index] = true;
    }
    if (!item.isComment) {
      return;
    }
    const body = commentBody(item);
    if (isCssIgnoreStart(body)) {
      inRange = true;
    } else if (isCssIgnoreEnd(body)) {
      inRange = false;
    } else if (isCssIgnoreComment(body)) {
      // The next statement, with everything nested in it.
      for (let next = index + 1; next < items.length; next++) {
        if (next > index + 1 && items[next]!.depth <= items[index + 1]!.depth) {
          break;
        }
        ignored[next] = true;
      }
    }
  });
  return ignored;
}

// Only where a space already follows the colon: Sass reads `display:none` as a selector, not a declaration.
const SPACED_DECLARATION = /^(\$?-?[A-Za-z_][\w-]*)[ \t]*:[ \t]+(?=\S)/;

/** The first line of a statement, with one space after the colon of a declaration or variable. */
export function sassHeadText(items: readonly SassItem[], index: number): string {
  const item = items[index]!;
  const head = item.lines[0]!.text;
  // With something nested under it, `font: bold` may be a selector or a property namespace.
  const hasChildren = (items[index + 1]?.depth ?? 0) > item.depth;
  // A comma outside brackets continues a selector list.
  return item.isComment || hasChildren || scanLine(head, 0).comma ? head : head.replace(SPACED_DECLARATION, "$1: ");
}

/** The nesting and the lines of a file: what formatting must not change. */
export function sassStructure(ast: SassAst): string {
  const ignored = ignoredSassItems(ast.items);
  return JSON.stringify(
    ast.items.map((item, index) => [
      item.depth,
      ...item.lines
        .filter((line) => line.text !== "")
        .map((line, n) => (n === 0 && !ignored[index] ? sassHeadText(ast.items, index) : line.text).trim())
    ])
  );
}

import { Language, Parser, type Node, type Tree } from "web-tree-sitter";

export interface PythonWasm {
  readonly runtime: Uint8Array;
  readonly grammar: Uint8Array;
}

export interface Token {
  type: string;
  text: string;
  /** Offsets in the source without its byte order mark. */
  start: number;
  end: number;
  parent: string;
  field: string | null;
  inSlice: boolean;
  /** Number of indented blocks around the token. */
  blocks: number;
}

export interface PhysicalLine {
  indent: string;
  /** Blank lines above this line, inside the same statement. */
  blankBefore: number;
  tokens: Token[];
}

/** A statement with its continuation lines, or a comment on its own line. */
export interface LogicalLine {
  isComment: boolean;
  definition: "function" | "class" | null;
  isDecorator: boolean;
  /** A one-line definition whose body is `...`. */
  isStub: boolean;
  depth: number;
  blankBefore: number;
  /** A page break among the blank lines above. */
  formFeed: boolean;
  lines: PhysicalLine[];
}

export interface PythonAst {
  bom: string;
  items: LogicalLine[];
  blankAfter: number;
  formFeedAfter: boolean;
  commentCount: number;
}

let parser: Parser | undefined;

export async function initPythonParser(wasm: PythonWasm): Promise<void> {
  await Parser.init({ wasmBinary: wasm.runtime });
  const language = await Language.load(wasm.grammar);
  parser = new Parser();
  parser.setLanguage(language);
}

const fail = (message: string, source: string, offset: number): never => {
  const before = source.slice(0, offset).split("\n");
  throw Object.assign(new Error(message), { line: before.length, column: before.at(-1)!.length + 1 });
};

function firstError(node: Node): Node {
  const child = node.children.find((c) => c.hasError || c.isMissing);
  return child ? firstError(child) : node;
}

function withTree<T>(source: string, read: (tree: Tree) => T): T {
  const tree = parser?.parse(source);
  if (!tree) {
    throw new Error("The Python parser is not ready.");
  }
  try {
    if (tree.rootNode.hasError) {
      fail("Python syntax error.", source, firstError(tree.rootNode).startIndex);
    }
    return read(tree);
  } finally {
    tree.delete();
  }
}

// Strings stay whole: nothing inside them is ever rewritten.
const OPAQUE = new Set(["string", "comment", "line_continuation"]);

/** Whether a `-` in a match pattern is the sign of a number, as patterns have no node for that. */
function isPatternSign(node: Node, index: number): boolean {
  const before = node.child(index - 1)?.type;
  return node.type.endsWith("_pattern") && before !== "integer" && before !== "float";
}

function collectTokens(
  node: Node,
  parent: string,
  field: string | null,
  blocks: number,
  inSlice: boolean,
  out: Token[]
): void {
  if (node.childCount === 0 || OPAQUE.has(node.type)) {
    let text = node.text;
    if (node.type === "comment") {
      // Only Python's own whitespace: other characters at the end of a comment are part of it.
      text = text.replace(/[ \t\f\r]+$/, "");
    } else if (node.type === "line_continuation") {
      text = "\\";
    }
    if (text.length > 0) {
      out.push({
        type: node.type,
        text,
        start: node.startIndex,
        end: node.startIndex + text.length,
        parent,
        field,
        inSlice,
        blocks
      });
    }
    return;
  }
  const inner = node.type === "block" ? blocks + 1 : blocks;
  const sliced = inSlice || node.type === "slice";
  for (let i = 0; i < node.childCount; i++) {
    const child = node.child(i)!;
    const parentType = child.type === "-" && isPatternSign(node, i) ? "unary_operator" : node.type;
    collectTokens(child, parentType, node.fieldNameForChild(i), inner, sliced, out);
  }
}

/** The grammar reads some backslash continuations as blank space, so they have no node. Adds them back. */
function restoreContinuations(source: string, tokens: readonly Token[]): Token[] {
  const out: Token[] = [];
  let previous: Token | undefined;
  for (const token of tokens) {
    const from = previous?.end ?? 0;
    for (const match of source.slice(from, token.start).matchAll(/\\(?=\r?\n)/g)) {
      const start = from + match.index;
      out.push({
        type: "line_continuation",
        text: "\\",
        start,
        end: start + 1,
        parent: "",
        field: null,
        inSlice: previous?.inSlice === true && token.inSlice,
        blocks: token.blocks
      });
    }
    out.push(token);
    previous = token;
  }
  return out;
}

/** The column of an indentation, with tabs every 8 and every 1: Python refuses files where the two disagree. */
function columns(indent: string): [number, number] {
  let wide = 0;
  let narrow = 0;
  for (const ch of indent) {
    if (ch === "\t") {
      wide += 8 - (wide % 8);
      narrow++;
    } else if (ch === "\f") {
      wide = 0;
      narrow = 0;
    } else {
      wide++;
      narrow++;
    }
  }
  return [wide, narrow];
}

function classify(item: LogicalLine): void {
  const code = item.lines.flatMap((line) => line.tokens).filter((token) => token.type !== "comment");
  const keyword = code[0]?.type === "async" ? code[1]?.type : code[0]?.type;
  item.definition = keyword === "def" ? "function" : keyword === "class" ? "class" : null;
  item.isDecorator = code[0]?.type === "@" && code[0].parent === "decorator";
  item.isStub =
    item.definition !== null && item.lines.length === 1 && code.at(-2)?.type === ":" && code.at(-1)?.type === "ellipsis";
}

function buildItems(
  source: string,
  tokens: readonly Token[]
): { items: LogicalLine[]; blankAfter: number; formFeedAfter: boolean } {
  const items: LogicalLine[] = [];
  const treeDepth: number[] = [];
  let open = 0;
  let previous: Token | undefined;
  let end = 0;

  const gapBefore = (offset: number): string => {
    const gap = source.slice(end, offset);
    // Every character outside a token must be plain whitespace, so nothing is dropped.
    const stray = gap.search(/[^ \t\f\r\n]/);
    if (stray !== -1) {
      fail("Unsupported character in Python source.", source, end + stray);
    }
    return gap;
  };

  // The first part of a gap ends the line before, except at the start of the file.
  const hasFormFeed = (parts: string[]): boolean => parts.slice(previous === undefined ? 0 : 1).join("").includes("\f");

  for (const token of tokens) {
    const parts = gapBefore(token.start).split("\n");
    const newLine = previous === undefined || parts.length > 1;
    if (newLine) {
      const indent = parts.at(-1)!.replaceAll("\r", "");
      const blankBefore = previous === undefined ? parts.length - 1 : parts.length - 2;
      // A backslash joins only the very next line: after a blank one, a new statement starts.
      if (previous !== undefined && (open > 0 || (previous.type === "line_continuation" && parts.length === 2))) {
        items.at(-1)!.lines.push({ indent, blankBefore, tokens: [token] });
      } else {
        items.push({
          isComment: token.type === "comment",
          definition: null,
          isDecorator: false,
          isStub: false,
          depth: 0,
          blankBefore,
          formFeed: hasFormFeed(parts),
          lines: [{ indent, blankBefore: 0, tokens: [token] }]
        });
        treeDepth.push(token.blocks);
      }
    } else {
      items.at(-1)!.lines.at(-1)!.tokens.push(token);
    }
    if (token.type === "(" || token.type === "[" || token.type === "{") {
      open++;
    } else if (token.type === ")" || token.type === "]" || token.type === "}") {
      open--;
    }
    previous = token;
    end = token.end;
  }

  items.forEach(classify);
  assignDepths(source, items, treeDepth);
  refuseUnfinished(source, items);
  const parts = gapBefore(source.length).split("\n");
  const tail = parts.length - 1;
  const blankAfter = previous === undefined ? tail : Math.max(0, tail - 1);
  return { items, blankAfter, formFeedAfter: hasFormFeed(parts) };
}

function assignDepths(source: string, items: LogicalLine[], treeDepth: readonly number[]): void {
  // Columns of the open indentation levels, checked the way Python's tokenizer does it.
  const stack: [number, number][] = [[0, 0]];
  const levelsAt: number[][] = items.map(() => [0]);
  items.forEach((item, index) => {
    if (item.isComment) {
      levelsAt[index] = stack.map(([wide]) => wide);
      return;
    }
    const first = item.lines[0]!;
    const [wide, narrow] = columns(first.indent);
    const offset = first.tokens[0]!.start;
    const mismatch = (): never => fail("Ambiguous Python indentation.", source, offset);
    if (wide > stack.at(-1)![0]) {
      if (narrow <= stack.at(-1)![1]) {
        mismatch();
      }
      stack.push([wide, narrow]);
    } else {
      while (wide < stack.at(-1)![0]) {
        stack.pop();
      }
      if (wide !== stack.at(-1)![0] || narrow !== stack.at(-1)![1]) {
        mismatch();
      }
    }
    item.depth = stack.length - 1;
    if (item.depth !== treeDepth[index]) {
      mismatch();
    }
    levelsAt[index] = stack.map(([w]) => w);
  });

  // A comment goes with the code after it, unless it was written deeper: then with the block above.
  let next: LogicalLine | undefined;
  for (let index = items.length - 1; index >= 0; index--) {
    const item = items[index]!;
    if (!item.isComment) {
      next = item;
      continue;
    }
    const column = columns(item.lines[0]!.indent)[0];
    const nextColumn = next ? columns(next.lines[0]!.indent)[0] : 0;
    // Right after a line that opens a block, the code after is the deeper of the two.
    const above = column > nextColumn ? levelsAt[index]!.filter((level) => level <= column).length - 1 : 0;
    item.depth = Math.max(above, next?.depth ?? 0);
  }
}

// Nothing valid ends in one of these. `*` is absent because of `import *`.
const NEEDS_MORE = new Set([
  "=", "+=", "-=", "*=", "/=", "//=", "%=", "**=", ">>=", "<<=", "&=", "^=", "|=", "@=", ":=", "->",
  "+", "-", "/", "//", "%", "@", "**", "<<", ">>", "&", "|", "^", "==", "!=", "<", ">", "<=", ">=",
  ".", "and", "or", "not", "in", "is"
]);

/** The grammar accepts a block header without a body and a statement cut short. Python does not. */
function refuseUnfinished(source: string, items: readonly LogicalLine[]): void {
  let next: LogicalLine | undefined;
  for (let index = items.length - 1; index >= 0; index--) {
    const item = items[index]!;
    if (item.isComment) {
      continue;
    }
    const last = item.lines
      .flatMap((line) => line.tokens)
      .filter((t) => t.type !== "comment" && t.type !== "line_continuation")
      .at(-1)!;
    if ((last.type === ":" && (next?.depth ?? 0) <= item.depth) || NEEDS_MORE.has(last.type)) {
      fail("Unfinished Python statement.", source, last.start);
    }
    next = item;
  }
}

/** Reads a file into logical lines. Throws on anything it cannot read with certainty. */
export function parsePython(text: string): PythonAst {
  const bom = text.startsWith("\ufeff") ? "\ufeff" : "";
  const source = text.slice(bom.length);
  const lone = source.search(/\r(?!\n)/);
  if (lone !== -1) {
    fail("Unsupported line ending.", source, lone);
  }
  return withTree(source, (tree) => {
    const tokens: Token[] = [];
    collectTokens(tree.rootNode, "", null, 0, false, tokens);
    return {
      bom,
      ...buildItems(source, restoreContinuations(source, tokens)),
      commentCount: tokens.filter((token) => token.type === "comment").length
    };
  });
}

/** What formatting must not change: the tokens, how they are split into lines, and the nesting. */
export function pythonStructure(ast: PythonAst): string {
  return JSON.stringify(
    ast.items.map((item) => [
      item.depth,
      item.lines.map((line) =>
        line.tokens.map((t) => [
          t.type,
          t.text.replaceAll("\r\n", "\n"),
          // Where a comment or a backslash hangs in the tree follows its indentation, not the program.
          t.type === "comment" || t.type === "line_continuation" ? 0 : t.blocks
        ])
      )
    ])
  );
}

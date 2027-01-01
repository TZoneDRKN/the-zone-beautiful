import { Language, Parser, type Node, type Tree } from "web-tree-sitter";

export interface PythonWasm {
  readonly runtime: Uint8Array;
  readonly grammar: Uint8Array;
}

let parser: Parser | undefined;

export async function initPythonParser(wasm: PythonWasm): Promise<void> {
  await Parser.init({ wasmBinary: wasm.runtime });
  const language = await Language.load(wasm.grammar);
  parser = new Parser();
  parser.setLanguage(language);
}

function firstError(node: Node): Node {
  const child = node.children.find((c) => c.hasError || c.isMissing);
  return child ? firstError(child) : node;
}

/** Parses and hands the tree to `read`, freeing it afterwards. Throws on any syntax error. */
export function withTree<T>(source: string, read: (tree: Tree) => T): T {
  const tree = parser?.parse(source);
  if (!tree) {
    throw new Error("The Python parser is not ready.");
  }
  try {
    const root = tree.rootNode;
    if (root.hasError) {
      const { row, column } = firstError(root).startPosition;
      throw Object.assign(new Error("Python syntax error."), { line: row + 1, column: column + 1 });
    }
    return read(tree);
  } finally {
    tree.delete();
  }
}

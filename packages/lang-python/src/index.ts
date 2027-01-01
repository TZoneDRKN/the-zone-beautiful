import type { FormatContext, LanguagePlugin } from "@the-zone-beautiful/core";
import { initPythonParser, parsePython, pythonStructure, type PythonAst, type PythonWasm } from "./parser.js";
import { printPythonToDoc } from "./printer.js";

export const LANG_PYTHON_VERSION = "0.5.0";

export * from "./parser.js";
export * from "./printer.js";

export function createPythonPlugin(loadWasm: () => Promise<PythonWasm>): LanguagePlugin<PythonAst> {
  // What each run read, so the check after printing does not parse the source a second time.
  const structures = new WeakMap<FormatContext, string>();

  return {
    id: "lang-python",
    languages: ["python"],
    extensions: { ".py": "python", ".pyi": "python", ".pyw": "python" },

    async init() {
      await initPythonParser(await loadWasm());
    },

    parse(source, ctx) {
      const ast = parsePython(source);
      structures.set(ctx, pythonStructure(ast));
      return { ast, commentCount: ast.commentCount };
    },

    async printToDoc(parsed, ctx) {
      return printPythonToDoc(parsed.ast, ctx);
    },

    verifyReparse(formatted, ctx) {
      const after = parsePython(formatted);
      if (pythonStructure(after) !== structures.get(ctx)) {
        throw new Error("Formatting would change the program.");
      }
      return { commentCount: after.commentCount };
    }
  };
}

import type { LanguagePlugin } from "@the-zone-beautiful/core";
import { initPythonParser, parsePython, pythonStructure, type PythonAst, type PythonWasm } from "./parser.js";
import { printPythonToDoc } from "./printer.js";

export const LANG_PYTHON_VERSION = "0.5.0";

export * from "./parser.js";
export * from "./printer.js";

export function createPythonPlugin(loadWasm: () => Promise<PythonWasm>): LanguagePlugin<PythonAst> {
  return {
    id: "lang-python",
    languages: ["python"],
    extensions: { ".py": "python", ".pyi": "python", ".pyw": "python" },

    async init() {
      await initPythonParser(await loadWasm());
    },

    parse(source) {
      const ast = parsePython(source);
      return { ast, commentCount: ast.commentCount };
    },

    async printToDoc(parsed, ctx) {
      return printPythonToDoc(parsed.ast, ctx);
    },

    verifyReparse(formatted, ctx) {
      const after = parsePython(formatted);
      if (pythonStructure(after) !== pythonStructure(parsePython(ctx.source))) {
        throw new Error("Formatting would change the program.");
      }
      return { commentCount: after.commentCount };
    }
  };
}

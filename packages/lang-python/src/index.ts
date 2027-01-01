import { concat, verbatim, type LanguagePlugin } from "@the-zone-beautiful/core";
import { initPythonParser, withTree, type PythonWasm } from "./parser.js";

export const LANG_PYTHON_VERSION = "0.5.0";

export * from "./parser.js";

export interface PythonAst {
  readonly source: string;
}

export function createPythonPlugin(loadWasm: () => Promise<PythonWasm>): LanguagePlugin<PythonAst> {
  return {
    id: "lang-python",
    languages: ["python"],
    extensions: { ".py": "python", ".pyi": "python", ".pyw": "python" },

    async init() {
      await initPythonParser(await loadWasm());
    },

    parse(source) {
      return withTree(source, () => ({ ast: { source }, commentCount: 0 }));
    },

    async printToDoc(parsed) {
      return { doc: concat([verbatim(parsed.ast.source.replace(/\n$/, ""))]), printedCommentCount: 0 };
    },

    verifyReparse(formatted) {
      return withTree(formatted, () => ({ commentCount: 0 }));
    }
  };
}

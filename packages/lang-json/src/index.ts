import type { LanguagePlugin } from "@the-zone-beautiful/core";
import { parseJsonSource, type JsonMode, type JsonParsedAst } from "./parser.js";
import { printJsonToDoc } from "./printer.js";
import { findJsonEnclosingRange } from "./range.js";

export const LANG_JSON_VERSION = "0.3.2";

export * from "./parser.js";
export * from "./printer.js";
export * from "./range.js";

/** `.json` files that are read as JSONC, comments included. */
function jsoncByName(path: string): "jsonc" | undefined {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const known =
    /^[tj]sconfig(\.[^/]+)?\.json$/.test(name) ||
    [".tzonebeautiful.json", ".prettierrc.json", ".eslintrc.json", "devcontainer.json", ".devcontainer.json"].includes(name) ||
    path.includes("/.vscode/");
  return known ? "jsonc" : undefined;
}

function createJsonPlugin(mode: JsonMode): LanguagePlugin<JsonParsedAst> {
  return {
    id: `lang-json-${mode}`,
    languages: [mode],
    extensions: { [`.${mode}`]: mode },
    ...(mode === "json" ? { languageForPath: jsoncByName } : {}),

    parse(source) {
      const ast = parseJsonSource(source, mode);
      return { ast, commentCount: ast.commentCount };
    },

    async printToDoc(parsed, ctx) {
      return printJsonToDoc(parsed.ast, ctx);
    },

    verifyReparse(formatted) {
      const reparsed = parseJsonSource(formatted, mode);
      return { commentCount: reparsed.commentCount };
    },

    findEnclosingRange(parsed, startOffset, endOffset, ctx) {
      return findJsonEnclosingRange(parsed.ast, startOffset, endOffset, ctx.source);
    }
  };
}

export const jsonLanguagePlugin: LanguagePlugin<JsonParsedAst> = createJsonPlugin("json");
export const jsoncLanguagePlugin: LanguagePlugin<JsonParsedAst> = createJsonPlugin("jsonc");

export const jsonLanguagePlugins: readonly LanguagePlugin[] = [
  jsonLanguagePlugin as LanguagePlugin,
  jsoncLanguagePlugin as LanguagePlugin
];

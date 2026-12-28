import type { LanguagePlugin } from "@the-zone-beautiful/core";
import { parseJsonSource, type JsonMode, type JsonParsedAst } from "./parser.js";
import { printJsonToDoc } from "./printer.js";
import { findJsonEnclosingRange } from "./range.js";

export const LANG_JSON_VERSION = "0.2.10";

export * from "./parser.js";
export * from "./printer.js";
export * from "./range.js";

function createJsonPlugin(mode: JsonMode): LanguagePlugin<JsonParsedAst> {
  return {
    id: `lang-json-${mode}`,
    languages: [mode],
    extensions: mode === "json" ? [".json"] : [".jsonc"],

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

import type { LanguagePlugin } from "@the-zone-beautiful/core";
import { attachCommentsSingleOwner } from "./comments.js";
import { parseJsSource } from "./parser.js";
import { printAstToDoc, type PrintAstInput } from "./printer/index.js";
import { findJsEnclosingRange } from "./range.js";

export const LANG_JS_VERSION = "0.5.0";

export * from "./parser.js";
export * from "./comments.js";
export * from "./ignore.js";
export * from "./range.js";
export * from "./quotes.js";
export { printAstToDoc, type PrintAstInput } from "./printer/index.js";

export type JsPluginParsedAst = PrintAstInput;

export const jsLanguagePlugin: LanguagePlugin<JsPluginParsedAst> = {
  id: "lang-js",
  languages: ["javascript", "javascriptreact", "typescript", "typescriptreact"],
  extensions: {
    ".js": "javascript",
    ".mjs": "javascript",
    ".cjs": "javascript",
    ".jsx": "javascriptreact",
    ".ts": "typescript",
    ".mts": "typescript",
    ".cts": "typescript",
    ".d.ts": "typescript",
    ".d.mts": "typescript",
    ".d.cts": "typescript",
    ".tsx": "typescriptreact"
  },

  parse(source, ctx) {
    const { file, usedLegacyDecorators } = parseJsSource(source, ctx.languageId, ctx.filePath);
    const { attachments, comments, totalCount } = attachCommentsSingleOwner(file);
    return {
      ast: {
        file,
        comments,
        attachments,
        totalCount,
        usedLegacyDecorators
      },
      commentCount: totalCount
    };
  },

  async printToDoc(parsed, ctx) {
    return printAstToDoc(parsed.ast, ctx.source, ctx.config, ctx.languageId, ctx.autoQuoteHints);
  },

  verifyReparse(formatted, ctx) {
    const { file } = parseJsSource(formatted, ctx.languageId, ctx.filePath, undefined, {
      collectTokens: false
    });
    return { commentCount: (file.comments ?? []).length };
  },

  findEnclosingRange(parsed, startOffset, endOffset, ctx) {
    return findJsEnclosingRange(parsed.ast.file, startOffset, endOffset, ctx);
  }
};

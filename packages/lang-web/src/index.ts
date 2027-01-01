import type { LanguagePlugin } from "@the-zone-beautiful/core";
import { parseHtmlSource, type HtmlParsedAst } from "./html/parser.js";
import { printHtmlToDoc } from "./html/printer.js";
import { findHtmlEnclosingRange } from "./html/range.js";
import { parseCssSource, type CssParsedAst } from "./css/parser.js";
import { printCssToDoc } from "./css/printer.js";
import { findCssEnclosingRange } from "./css/range.js";
import { parseSassSource, sassStructure, type SassAst } from "./sass/parser.js";
import { printSassToDoc } from "./sass/printer.js";

export const LANG_WEB_VERSION = "0.5.0";

export * from "./html/parser.js";
export * from "./html/entities.js";
export * from "./html/ignore.js";
export * from "./html/printer.js";
export * from "./html/range.js";
export * from "./css/parser.js";
export * from "./css/tokenizer.js";
export * from "./css/ignore.js";
export * from "./css/printer.js";
export * from "./css/range.js";
export * from "./sass/parser.js";
export * from "./sass/printer.js";

export const htmlLanguagePlugin: LanguagePlugin<HtmlParsedAst> = {
  id: "lang-web-html",
  languages: ["html"],
  extensions: { ".html": "html", ".htm": "html" },

  parse(source) {
    const ast = parseHtmlSource(source);
    return { ast, commentCount: ast.commentCount };
  },

  async printToDoc(parsed, ctx) {
    return printHtmlToDoc(parsed.ast, ctx);
  },

  verifyReparse(formatted) {
    const reparsed = parseHtmlSource(formatted);
    return { commentCount: reparsed.commentCount };
  },

  findEnclosingRange(parsed, startOffset, endOffset, ctx) {
    return findHtmlEnclosingRange(parsed.ast, startOffset, endOffset, ctx);
  }
};

function resolveCssLanguage(languageId: string): "css" | "scss" {
  return languageId === "scss" ? "scss" : "css";
}

export const cssLanguagePlugin: LanguagePlugin<CssParsedAst> = {
  id: "lang-web-css",
  languages: ["css", "scss"],
  extensions: { ".css": "css", ".scss": "scss" },

  parse(source, ctx) {
    const ast = parseCssSource(source, resolveCssLanguage(ctx.languageId));
    return { ast, commentCount: ast.commentCount };
  },

  async printToDoc(parsed, ctx) {
    return printCssToDoc(parsed.ast, ctx);
  },

  verifyReparse(formatted, ctx) {
    const reparsed = parseCssSource(formatted, resolveCssLanguage(ctx.languageId));
    return { commentCount: reparsed.commentCount };
  },

  findEnclosingRange(parsed, startOffset, endOffset, ctx) {
    return findCssEnclosingRange(parsed.ast, startOffset, endOffset, ctx.source);
  }
};

export const sassLanguagePlugin: LanguagePlugin<SassAst> = {
  id: "lang-web-sass",
  languages: ["sass"],
  extensions: { ".sass": "sass" },

  parse(source) {
    const ast = parseSassSource(source);
    return { ast, commentCount: ast.commentCount };
  },

  async printToDoc(parsed, ctx) {
    return printSassToDoc(parsed.ast, ctx);
  },

  verifyReparse(formatted, ctx) {
    const reparsed = parseSassSource(formatted);
    if (sassStructure(reparsed) !== sassStructure(parseSassSource(ctx.source))) {
      throw new Error("The nesting or the lines of the file would change.");
    }
    return { commentCount: reparsed.commentCount };
  }
};

export const webLanguagePlugins: readonly LanguagePlugin[] = [
  htmlLanguagePlugin as LanguagePlugin,
  cssLanguagePlugin as LanguagePlugin,
  sassLanguagePlugin as LanguagePlugin
];

import type { LineBreaksConfig, ResolvedConfig, ZoneBeautifulConfig } from "./types.js";

export const DEFAULT_LINE_BREAKS: Readonly<LineBreaksConfig> = {
  jsxElement: "preserve",
  jsxAttributes: "preserve",
  objectLiteral: "preserve",
  arrayLiteral: "preserve",
  functionParams: "preserve",
  callArgs: "preserve",
  methodChains: "preserve",
  imports: "preserve",
  ternary: "preserve",
  htmlElements: "preserve",
  htmlAttributes: "preserve",
  cssRules: "preserve"
};

export const BUILT_IN_DEFAULTS: Readonly<ResolvedConfig> = {
  tabWidth: 4,
  useTabs: false,
  printWidth: 100,
  endOfLine: "auto",
  quotes: "double",
  jsxQuotes: "double",
  htmlQuotes: "double",
  autoQuoteMode: "file",
  quoteProps: "preserve",
  operatorPosition: "end",
  semicolons: "insert",
  trailingComma: "es5",
  bracketSpacing: true,
  bracketSameLine: false,
  singleAttributePerLine: false,
  arrowParens: "always",
  placeOpenBraceOnNewLine: false,
  alignObjectProperties: "none",
  returnParentheses: "auto",
  htmlWhitespaceSensitivity: "css",
  maxBlankLines: 1,
  preserveEdgeBlankLines: false,
  sortImports: false,
  sortImportsPastStyles: false,
  trimTrailingWhitespace: true,
  insertFinalNewline: true,
  lineBreaks: { ...DEFAULT_LINE_BREAKS }
};

export function createStarterConfig(): ZoneBeautifulConfig {
  return {
    ...BUILT_IN_DEFAULTS,
    lineBreaks: { ...DEFAULT_LINE_BREAKS }
  };
}

import type { LineBreakMode } from "../doc/types.js";

export interface LineBreaksConfig {
  jsxElement: LineBreakMode;
  jsxAttributes: LineBreakMode;
  objectLiteral: LineBreakMode;
  arrayLiteral: LineBreakMode;
  functionParams: LineBreakMode;
  callArgs: LineBreakMode;
  methodChains: LineBreakMode;
  imports: LineBreakMode;
  ternary: LineBreakMode;
  htmlElements: LineBreakMode;
  htmlAttributes: LineBreakMode;
  cssRules: LineBreakMode;
}

export type ConfigOverrideOptions = Partial<
  Omit<ZoneBeautifulConfig, "overrides" | "lineBreaks">
> & {
  lineBreaks?: Partial<LineBreaksConfig>;
};

export interface ConfigOverrideRule {
  files: string[];
  options: ConfigOverrideOptions;
}

export type QuoteChoice = "double" | "single";
export type QuoteMode = QuoteChoice | "preserve" | "auto";
export type AutoQuoteMode = "file" | "project-majority" | "project-follow";
export type QuoteCategory =
  | "jsImports"
  | "jsStrings"
  | "jsxAttributes"
  | "htmlAttributes"
  | "cssStrings";
export type QuotePropsMode = "preserve" | "as-needed" | "consistent";
export type OperatorPosition = "end" | "start";
export type AutoQuoteHints = Partial<Record<QuoteCategory, QuoteChoice>>;

export interface ZoneBeautifulConfig {
  tabWidth: number;
  useTabs: boolean;
  printWidth: number;
  endOfLine: "lf" | "crlf" | "auto";
  quotes: QuoteMode;
  jsxQuotes: QuoteMode;
  htmlQuotes: QuoteMode;
  autoQuoteMode: AutoQuoteMode;
  quoteProps: QuotePropsMode;
  operatorPosition: OperatorPosition;
  semicolons: "insert" | "remove" | "preserve";
  trailingComma: "all" | "es5" | "none" | "preserve";
  bracketSpacing: boolean;
  bracketSameLine: boolean;
  singleAttributePerLine: boolean;
  arrowParens: "always" | "avoid" | "preserve";
  placeOpenBraceOnNewLine: boolean;
  alignObjectProperties: "none" | "colon" | "value";
  returnParentheses: "auto" | "always" | "omit-single-root";
  htmlWhitespaceSensitivity: "css" | "strict" | "ignore";
  maxBlankLines: number;
  preserveEdgeBlankLines: boolean;
  /** Sorts JS/TS imports. Off by default because it changes the order modules are evaluated in. */
  sortImports: boolean;
  /** With `sortImports`, lets packages be sorted past style imports. */
  sortImportsPastStyles: boolean;
  trimTrailingWhitespace: boolean;
  insertFinalNewline: boolean;
  lineBreaks: LineBreaksConfig;
  overrides?: ConfigOverrideRule[];
}

export type ResolvedConfig = Omit<ZoneBeautifulConfig, "overrides">;
export type EditorFormattingFallback = ConfigOverrideOptions;

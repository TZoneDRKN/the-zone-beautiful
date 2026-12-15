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

export interface ZoneBeautifulConfig {
  tabWidth: number;
  useTabs: boolean;
  printWidth: number;
  endOfLine: "lf" | "crlf" | "auto";
  quotes: "double" | "single" | "preserve";
  jsxQuotes: "double" | "single" | "preserve";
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
  trimTrailingWhitespace: boolean;
  insertFinalNewline: boolean;
  lineBreaks: LineBreaksConfig;
  overrides?: ConfigOverrideRule[];
}

export type ResolvedConfig = Omit<ZoneBeautifulConfig, "overrides">;
export type EditorFormattingFallback = ConfigOverrideOptions;

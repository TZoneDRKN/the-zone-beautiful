import type { AutoQuoteHints, ResolvedConfig } from "../config/types.js";
import type { Doc } from "../doc/types.js";

export type LanguageId =
  | "javascript"
  | "javascriptreact"
  | "typescript"
  | "typescriptreact"
  | "html"
  | "css"
  | "scss"
  | "sass"
  | "json"
  | "jsonc"
  // Plugins may add languages; the names above keep their autocomplete.
  | (string & {});

export type FormatErrorCode =
  | "UNSUPPORTED_LANGUAGE"
  | "CONFIG_ERROR"
  | "PARSE_ERROR"
  | "POST_FORMAT_PARSE_ERROR"
  | "COMMENT_INTEGRITY_ERROR"
  | "INTERNAL_ERROR";

export interface FormatError {
  readonly code: FormatErrorCode;
  readonly message: string;
  readonly line?: number;
  readonly column?: number;
  readonly languageId?: string;
}

export interface FormatWarning {
  readonly code: "EMBEDDED_PARSE_FALLBACK" | "RANGE_FALLBACK";
  readonly message: string;
  readonly line?: number;
  readonly column?: number;
  readonly languageId?: string;
}

export interface FormatSuccess {
  readonly ok: true;
  readonly formatted: string;
  readonly changed: boolean;
  readonly languageId: LanguageId;
  readonly warnings?: readonly FormatWarning[];
}

export interface FormatFailure {
  readonly ok: false;
  readonly formatted: string;
  readonly changed: false;
  readonly error: FormatError;
}

export type FormatResult = FormatSuccess | FormatFailure;

export interface FormatEmbeddedOptions {
  readonly baseIndentLevel?: number | undefined;
  readonly rangeOffset?: number | undefined;
  readonly autoQuoteHints?: AutoQuoteHints | undefined;
  readonly indentOutput?: boolean | undefined;
}

export interface FormatContext {
  readonly source: string;
  readonly filePath?: string;
  readonly languageId: LanguageId;
  readonly config: ResolvedConfig;
  readonly warnings: FormatWarning[];
  readonly autoQuoteHints?: AutoQuoteHints | undefined;
  /** The source is a block inside another document, so its end is not the end of a file. */
  readonly embedded?: boolean | undefined;
  formatEmbedded(
    languageId: LanguageId,
    code: string,
    options?: FormatEmbeddedOptions
  ): Promise<FormatResult>;
}

export interface ParsedUnit<TAst = unknown> {
  readonly ast: TAst;
  readonly commentCount: number;
}

export interface EnclosingRangeMatch {
  readonly startOffset: number;
  readonly endOffset: number;
  readonly isExpressionOnly?: boolean;
  readonly embedded?: {
    readonly languageId: LanguageId;
    readonly startOffset: number;
    readonly endOffset: number;
  };
}

export interface LanguagePlugin<TAst = unknown> {
  readonly id: string;
  readonly languages: readonly LanguageId[];
  /** The language of each file extension the plugin handles, such as `{ ".ts": "typescript" }`. */
  readonly extensions: Readonly<Record<string, LanguageId>>;
  /** For file names that mean another language than their extension. Receives a lowercase `/` path. */
  languageForPath?(path: string): LanguageId | undefined;
  init?(): Promise<void>;
  parse(source: string, ctx: FormatContext): ParsedUnit<TAst>;
  printToDoc(
    parsed: ParsedUnit<TAst>,
    ctx: FormatContext
  ): Promise<{
    doc: Doc;
    printedCommentCount: number;
  }>;
  verifyReparse(formatted: string, ctx: FormatContext): { commentCount: number };
  findEnclosingRange?(
    parsed: ParsedUnit<TAst>,
    startOffset: number,
    endOffset: number,
    ctx: FormatContext
  ): EnclosingRangeMatch | null;
}

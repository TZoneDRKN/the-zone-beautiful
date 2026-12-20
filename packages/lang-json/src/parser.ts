import * as jsoncModule from "jsonc-parser";
import { ScanError, SyntaxKind, type JSONScanner } from "jsonc-parser";

const defaultExport = Reflect.get(jsoncModule as object, "default") as
  | typeof jsoncModule
  | undefined;
const createScanner = jsoncModule.createScanner ?? defaultExport?.createScanner;

export type JsonMode = "json" | "jsonc";

export interface JsonComment {
  readonly kind: "line" | "block";
  readonly text: string;
  readonly start: number;
  readonly end: number;
  readonly startLine: number;
  readonly endLine: number;
}

export interface JsonPrimitiveNode {
  readonly type: "string" | "number" | "boolean" | "null";
  readonly raw: string;
  readonly start: number;
  readonly end: number;
  readonly startLine: number;
  readonly endLine: number;
}

export interface JsonPropertyNode {
  readonly keyRaw: string;
  readonly keyStart: number;
  readonly keyEnd: number;
  readonly keyStartLine: number;
  readonly keyEndLine: number;
  readonly value: JsonValueNode;
  readonly start: number;
  readonly end: number;
  readonly startLine: number;
  readonly endLine: number;
  readonly valueEndLine: number;
  readonly commaEndLine?: number | undefined;
  readonly hasTrailingComma: boolean;
  readonly leadingComments: JsonComment[];
  readonly beforeColonComments: JsonComment[];
  readonly afterColonComments: JsonComment[];
  readonly trailingComments: JsonComment[];
}

export interface JsonArrayElementNode {
  readonly value: JsonValueNode;
  readonly start: number;
  readonly end: number;
  readonly startLine: number;
  readonly endLine: number;
  readonly commaEndLine?: number | undefined;
  readonly hasTrailingComma: boolean;
  readonly leadingComments: JsonComment[];
  readonly trailingComments: JsonComment[];
}

export interface JsonObjectNode {
  readonly type: "object";
  readonly properties: JsonPropertyNode[];
  readonly trailingInnerComments: JsonComment[];
  readonly start: number;
  readonly end: number;
  readonly startLine: number;
  readonly endLine: number;
  readonly openLine: number;
  readonly closeLine: number;
  readonly hasSourceBreak: boolean;
}

export interface JsonArrayNode {
  readonly type: "array";
  readonly elements: JsonArrayElementNode[];
  readonly trailingInnerComments: JsonComment[];
  readonly start: number;
  readonly end: number;
  readonly startLine: number;
  readonly endLine: number;
  readonly openLine: number;
  readonly closeLine: number;
  readonly hasSourceBreak: boolean;
}

export type JsonValueNode = JsonObjectNode | JsonArrayNode | JsonPrimitiveNode;

export interface JsonParsedAst {
  readonly mode: JsonMode;
  readonly root: JsonValueNode;
  readonly leadingComments: JsonComment[];
  readonly trailingComments: JsonComment[];
  readonly commentCount: number;
}

export class JsonSyntaxError extends Error {
  readonly line: number;
  readonly column: number;

  constructor(message: string, line: number, column: number) {
    super(message);
    this.name = "JsonSyntaxError";
    this.line = line;
    this.column = column;
  }
}

interface RawToken {
  readonly kind: number;
  readonly text: string;
  readonly start: number;
  readonly end: number;
  readonly startLine: number;
  readonly endLine: number;
}

function buildLineStarts(source: string): number[] {
  const starts = [0];
  for (let i = 0; i < source.length; i++) {
    if (source.charCodeAt(i) === 10 /* \n */) {
      starts.push(i + 1);
    }
  }
  return starts;
}

function offsetToLineCol(lineStarts: readonly number[], offset: number): {
  line: number;
  column: number;
} {
  let low = 0;
  let high = lineStarts.length - 1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (lineStarts[mid]! <= offset) {
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  const lineIdx = Math.max(0, high);
  return {
    line: lineIdx + 1,
    column: offset - lineStarts[lineIdx]! + 1
  };
}

function offsetToLine(lineStarts: readonly number[], offset: number): number {
  let low = 0;
  let high = lineStarts.length - 1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (lineStarts[mid]! <= offset) {
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return Math.max(0, high) + 1;
}

function scanErrorMessage(errorCode: number): string {
  switch (errorCode) {
    case ScanError.UnexpectedEndOfComment:
      return "Unterminated block comment.";
    case ScanError.UnexpectedEndOfString:
      return "Unterminated string literal.";
    case ScanError.UnexpectedEndOfNumber:
      return "Unexpected end of number literal.";
    case ScanError.InvalidUnicode:
      return "Invalid Unicode escape sequence.";
    case ScanError.InvalidEscapeCharacter:
      return "Invalid escape character in string literal.";
    case ScanError.InvalidCharacter:
      return "Invalid character in JSON input.";
    default:
      return "Invalid JSON token.";
  }
}

function tokenize(source: string, mode: JsonMode, lineStarts: readonly number[]): {
  tokens: RawToken[];
  comments: JsonComment[];
} {
  const scanner: JSONScanner = createScanner(source, false);
  const tokens: RawToken[] = [];
  const comments: JsonComment[] = [];

  while (true) {
    const kind = scanner.scan();
    if (kind === SyntaxKind.EOF) {
      break;
    }

    const start = scanner.getTokenOffset();
    const len = scanner.getTokenLength();
    const end = start + len;
    const scanErr = scanner.getTokenError();

    if (scanErr !== ScanError.None) {
      const loc = offsetToLineCol(lineStarts, start);
      throw new JsonSyntaxError(scanErrorMessage(scanErr), loc.line, loc.column);
    }

    if (kind === SyntaxKind.Trivia || kind === SyntaxKind.LineBreakTrivia) {
      continue;
    }

    const text = source.slice(start, end);
    const startLine = offsetToLine(lineStarts, start);
    const endLine = offsetToLine(lineStarts, Math.max(start, end - 1));

    if (kind === SyntaxKind.LineCommentTrivia || kind === SyntaxKind.BlockCommentTrivia) {
      if (mode === "json") {
        const loc = offsetToLineCol(lineStarts, start);
        throw new JsonSyntaxError("Comments are not allowed in strict JSON.", loc.line, loc.column);
      }
      comments.push({
        kind: kind === SyntaxKind.LineCommentTrivia ? "line" : "block",
        text,
        start,
        end,
        startLine,
        endLine
      });
      continue;
    }

    if (kind === SyntaxKind.Unknown) {
      const loc = offsetToLineCol(lineStarts, start);
      throw new JsonSyntaxError(`Unexpected token "${text}".`, loc.line, loc.column);
    }

    tokens.push({ kind, text, start, end, startLine, endLine });
  }

  return { tokens, comments };
}

class JsonParser {
  private pos = 0;
  private commentIdx = 0;

  constructor(
    private readonly tokens: readonly RawToken[],
    private readonly comments: readonly JsonComment[],
    private readonly mode: JsonMode,
    private readonly lineStarts: readonly number[],
    private readonly sourceLen: number
  ) {}

  private peek(): RawToken | undefined {
    return this.tokens[this.pos];
  }

  private advance(): RawToken {
    return this.tokens[this.pos++]!;
  }

  private fail(message: string, offset: number): never {
    const loc = offsetToLineCol(this.lineStarts, offset);
    throw new JsonSyntaxError(message, loc.line, loc.column);
  }

  private drainCommentsBefore(offset: number): JsonComment[] {
    const out: JsonComment[] = [];
    while (this.commentIdx < this.comments.length && this.comments[this.commentIdx]!.end <= offset) {
      out.push(this.comments[this.commentIdx++]!);
    }
    return out;
  }

  private drainSameLineCommentsBefore(line: number, beforeOffset: number): JsonComment[] {
    const out: JsonComment[] = [];
    while (this.commentIdx < this.comments.length) {
      const c = this.comments[this.commentIdx]!;
      if (c.startLine === line && c.end <= beforeOffset) {
        out.push(c);
        this.commentIdx++;
      } else {
        break;
      }
    }
    return out;
  }

  parseRoot(): JsonParsedAst {
    const first = this.peek();
    if (!first) {
      this.fail("Unexpected end of JSON input.", this.sourceLen);
    }
    const leadingComments = this.drainCommentsBefore(first.start);
    const root = this.parseValue();

    const extra = this.peek();
    if (extra) {
      this.fail(`Unexpected token "${extra.text}" after JSON root value.`, extra.start);
    }

    const trailingComments = this.drainCommentsBefore(Number.MAX_SAFE_INTEGER);
    return {
      mode: this.mode,
      root,
      leadingComments,
      trailingComments,
      commentCount: this.comments.length
    };
  }

  private parseValue(): JsonValueNode {
    const tok = this.peek();
    if (!tok) {
      this.fail("Expected JSON value.", this.sourceLen);
    }

    switch (tok.kind) {
      case SyntaxKind.OpenBraceToken:
        return this.parseObject();
      case SyntaxKind.OpenBracketToken:
        return this.parseArray();
      case SyntaxKind.StringLiteral:
        this.advance();
        return {
          type: "string",
          raw: tok.text,
          start: tok.start,
          end: tok.end,
          startLine: tok.startLine,
          endLine: tok.endLine
        };
      case SyntaxKind.NumericLiteral:
        this.advance();
        return {
          type: "number",
          raw: tok.text,
          start: tok.start,
          end: tok.end,
          startLine: tok.startLine,
          endLine: tok.endLine
        };
      case SyntaxKind.TrueKeyword:
      case SyntaxKind.FalseKeyword:
        this.advance();
        return {
          type: "boolean",
          raw: tok.text,
          start: tok.start,
          end: tok.end,
          startLine: tok.startLine,
          endLine: tok.endLine
        };
      case SyntaxKind.NullKeyword:
        this.advance();
        return {
          type: "null",
          raw: tok.text,
          start: tok.start,
          end: tok.end,
          startLine: tok.startLine,
          endLine: tok.endLine
        };
      default:
        this.fail(`Unexpected token "${tok.text}".`, tok.start);
    }
  }

  private parseObject(): JsonObjectNode {
    const openTok = this.advance();
    const properties: JsonPropertyNode[] = [];

    while (true) {
      const next = this.peek();
      if (!next) {
        this.fail("Expected property name or '}'.", openTok.start);
      }

      if (next.kind === SyntaxKind.CloseBraceToken) {
        const closeTok = this.advance();
        const trailingInnerComments = this.drainCommentsBefore(closeTok.start);
        return {
          type: "object",
          properties,
          trailingInnerComments,
          start: openTok.start,
          end: closeTok.end,
          startLine: openTok.startLine,
          endLine: closeTok.endLine,
          openLine: openTok.startLine,
          closeLine: closeTok.endLine,
          hasSourceBreak: closeTok.startLine > openTok.endLine
        };
      }

      if (next.kind !== SyntaxKind.StringLiteral) {
        this.fail(`Expected string property name, got "${next.text}".`, next.start);
      }

      const leadingComments = this.drainCommentsBefore(next.start);
      const keyTok = this.advance();

      const colonTok = this.peek();
      if (!colonTok || colonTok.kind !== SyntaxKind.ColonToken) {
        this.fail("Expected ':' after property name.", keyTok.end);
      }
      const beforeColonComments = this.drainCommentsBefore(colonTok.start);
      this.advance();

      const valTok = this.peek();
      if (!valTok) {
        this.fail("Expected property value after ':'.", colonTok.end);
      }
      const afterColonComments = this.drainCommentsBefore(valTok.start);
      const value = this.parseValue();

      const afterVal = this.peek();
      if (!afterVal) {
        this.fail("Expected ',' or '}' after object property value.", value.end);
      }

      let hasTrailingComma = false;
      let commaEndLine: number | undefined;
      let endOffset = value.end;
      let trailingComments: JsonComment[] = [];

      if (afterVal.kind === SyntaxKind.CommaToken) {
        // Attach comments on the same line as the value before the comma (rare block comments)
        const preCommaComments = this.drainSameLineCommentsBefore(value.endLine, afterVal.start);
        // Any remaining comments before comma must be separated by newlines; keep them as trailing too
        const otherPreComma = this.drainCommentsBefore(afterVal.start);
        const commaTok = this.advance();
        hasTrailingComma = true;
        commaEndLine = commaTok.endLine;
        endOffset = commaTok.end;

        const following = this.peek();
        if (!following) {
          this.fail("Expected property name or '}' after ','.", commaTok.end);
        }
        if (following.kind === SyntaxKind.CloseBraceToken && this.mode === "json") {
          this.fail("Trailing commas are not allowed in strict JSON.", commaTok.start);
        }
        const postCommaSameLine = this.drainSameLineCommentsBefore(commaTok.endLine, following.start);
        trailingComments = [...preCommaComments, ...otherPreComma, ...postCommaSameLine];
      } else if (afterVal.kind === SyntaxKind.CloseBraceToken) {
        trailingComments = this.drainSameLineCommentsBefore(value.endLine, afterVal.start);
      } else {
        this.fail(`Expected ',' or '}' in object, got "${afterVal.text}".`, afterVal.start);
      }

      properties.push({
        keyRaw: keyTok.text,
        keyStart: keyTok.start,
        keyEnd: keyTok.end,
        keyStartLine: keyTok.startLine,
        keyEndLine: keyTok.endLine,
        value,
        start: keyTok.start,
        end: endOffset,
        startLine: keyTok.startLine,
        endLine: commaEndLine ?? value.endLine,
        valueEndLine: value.endLine,
        commaEndLine,
        hasTrailingComma,
        leadingComments,
        beforeColonComments,
        afterColonComments,
        trailingComments
      });
    }
  }

  private parseArray(): JsonArrayNode {
    const openTok = this.advance();
    const elements: JsonArrayElementNode[] = [];

    while (true) {
      const next = this.peek();
      if (!next) {
        this.fail("Expected array element or ']'.", openTok.start);
      }

      if (next.kind === SyntaxKind.CloseBracketToken) {
        const closeTok = this.advance();
        const trailingInnerComments = this.drainCommentsBefore(closeTok.start);
        return {
          type: "array",
          elements,
          trailingInnerComments,
          start: openTok.start,
          end: closeTok.end,
          startLine: openTok.startLine,
          endLine: closeTok.endLine,
          openLine: openTok.startLine,
          closeLine: closeTok.endLine,
          hasSourceBreak: closeTok.startLine > openTok.endLine
        };
      }

      const leadingComments = this.drainCommentsBefore(next.start);
      const value = this.parseValue();

      const afterVal = this.peek();
      if (!afterVal) {
        this.fail("Expected ',' or ']' after array element.", value.end);
      }

      let hasTrailingComma = false;
      let commaEndLine: number | undefined;
      let endOffset = value.end;
      let trailingComments: JsonComment[] = [];

      if (afterVal.kind === SyntaxKind.CommaToken) {
        const preCommaComments = this.drainSameLineCommentsBefore(value.endLine, afterVal.start);
        const otherPreComma = this.drainCommentsBefore(afterVal.start);
        const commaTok = this.advance();
        hasTrailingComma = true;
        commaEndLine = commaTok.endLine;
        endOffset = commaTok.end;

        const following = this.peek();
        if (!following) {
          this.fail("Expected array element or ']' after ','.", commaTok.end);
        }
        if (following.kind === SyntaxKind.CloseBracketToken && this.mode === "json") {
          this.fail("Trailing commas are not allowed in strict JSON.", commaTok.start);
        }
        const postCommaSameLine = this.drainSameLineCommentsBefore(commaTok.endLine, following.start);
        trailingComments = [...preCommaComments, ...otherPreComma, ...postCommaSameLine];
      } else if (afterVal.kind === SyntaxKind.CloseBracketToken) {
        trailingComments = this.drainSameLineCommentsBefore(value.endLine, afterVal.start);
      } else {
        this.fail(`Expected ',' or ']' in array, got "${afterVal.text}".`, afterVal.start);
      }

      elements.push({
        value,
        start: value.start,
        end: endOffset,
        startLine: value.startLine,
        endLine: commaEndLine ?? value.endLine,
        commaEndLine,
        hasTrailingComma,
        leadingComments,
        trailingComments
      });
    }
  }
}

/** Parses JSON or JSONC source with exact token and comment locations, failing closed on errors. */
export function parseJsonSource(source: string, mode: JsonMode): JsonParsedAst {
  // A UTF-8 byte order mark is not part of the document; drop it like the other languages do.
  if (source.charCodeAt(0) === 0xfeff) {
    source = source.slice(1);
  }
  const lineStarts = buildLineStarts(source);
  const { tokens, comments } = tokenize(source, mode, lineStarts);
  const parser = new JsonParser(tokens, comments, mode, lineStarts, source.length);
  return parser.parseRoot();
}

import type { Token } from "./parser.js";

const OPENING = new Set(["(", "[", "{"]);
const CLOSING = new Set([")", "]", "}"]);
// What can be called or subscripted. `print` and `exec` are read as Python 2 keywords by the grammar.
const CALLABLE = new Set([
  "identifier", "string", "integer", "float", "true", "false", "none", "ellipsis", "print", "exec", ")", "]", "}"
]);
const OPERATORS = new Set([
  "=", "+=", "-=", "*=", "/=", "//=", "%=", "**=", ">>=", "<<=", "&=", "^=", "|=", "@=", ":=", "->",
  "==", "!=", "<", ">", "<=", ">=", "<>", "+", "-", "*", "/", "//", "%", "@", "<<", ">>", "&", "|", "^"
]);
const SPLATS = new Set(["list_splat", "dictionary_splat", "list_splat_pattern", "dictionary_splat_pattern", "splat_pattern", "splat_type"]);
const UNSPACED_EQUALS = new Set(["keyword_argument", "default_parameter", "keyword_pattern"]);

const isStar = (token: Token): boolean => token.type === "*" || token.type === "**";
const isGroupStar = (token: Token): boolean => token.type === "*" && token.parent.startsWith("except");

/** The whitespace to print between two tokens of a line. `written` is returned where PEP 8 takes either form. */
export function gapBetween(prev: Token, next: Token, written: string): string {
  if (next.type === "comment") {
    return written.length >= 2 ? written : "  ";
  }
  if (next.type === "line_continuation") {
    return written === "" ? "" : " ";
  }
  if ((prev.inSlice && next.inSlice) || isGroupStar(prev) || isGroupStar(next)) {
    return written;
  }
  if ((prev.type === "**" && prev.parent === "binary_operator") || (next.type === "**" && next.parent === "binary_operator")) {
    return written;
  }
  // `x[0, :]`: the comma keeps its space even before a colon.
  if (prev.type === "," && next.type === ":") {
    return " ";
  }
  if (OPENING.has(prev.type) || CLOSING.has(next.type) || next.type === "," || next.type === ";" || next.type === ":") {
    return "";
  }
  if (prev.type === "," || prev.type === ";" || prev.type === ":") {
    return " ";
  }
  if (next.type === ".") {
    // `1 .real` would become a float without its space.
    if (prev.type === "integer" || prev.type === "float") {
      return written;
    }
    return prev.type === "from" ? " " : "";
  }
  if (prev.type === ".") {
    return next.type === "import" ? " " : "";
  }
  if (
    (prev.parent === "unary_operator" && (prev.type === "-" || prev.type === "+" || prev.type === "~")) ||
    (isStar(prev) && SPLATS.has(prev.parent)) ||
    (prev.type === "@" && prev.parent === "decorator")
  ) {
    return "";
  }
  if ((prev.type === "=" && UNSPACED_EQUALS.has(prev.parent)) || (next.type === "=" && UNSPACED_EQUALS.has(next.parent))) {
    return "";
  }
  if (OPERATORS.has(prev.type) || OPERATORS.has(next.type)) {
    return " ";
  }
  if ((next.type === "(" || next.type === "[") && CALLABLE.has(prev.type)) {
    return "";
  }
  return " ";
}

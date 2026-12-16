import { describe, expect, it } from "vitest";
import { CssSyntaxError, parseCssSource } from "../src/css/parser.js";
import { tokenizeCssValue } from "../src/css/tokenizer.js";

describe("CSS/SCSS parser, raw comment accounting, and value tokenizer", () => {
  it("parses standard CSS with postcss and rejects SCSS // comments in .css files", () => {
    const css = ".card {\n  color: #fff;\n  /* block comment */\n}\n";
    const parsed = parseCssSource(css, "css");
    expect(parsed.isScss).toBe(false);
    expect(parsed.commentCount).toBe(1);

    expect(() => parseCssSource("// invalid in css\n.card { color: red; }\n", "css")).toThrowError(
      CssSyntaxError
    );
  });

  it("parses SCSS with // comments, $variables, #{...} interpolation, and control at-rules", () => {
    const scss = [
      "// top comment",
      "$accent: #09f;",
      "@mixin box($w) {",
      "  width: #{$w}px;",
      "}",
      "@if true {",
      "  .btn { @include box(10); }",
      "} @else {",
      "  .btn { color: $accent; }",
      "}"
    ].join("\n");

    const parsed = parseCssSource(scss, "scss");
    expect(parsed.isScss).toBe(true);
    expect(parsed.commentCount).toBe(1);
  });

  it("counts both AST Comment nodes and inline comments inside raws.selector/value/params", () => {
    const scss = [
      "/* ast-1 */",
      ".a /* raw-sel */,",
      ".b {",
      "  /* ast-2 */",
      "  color: red /* raw-val */ !important;",
      "}",
      "@media /* raw-param */ screen and (min-width: 600px) {",
      "  // ast-3",
      "  .c { margin: 0; }",
      "}"
    ].join("\n");

    const parsed = parseCssSource(scss, "scss");
    expect(parsed.commentCount).toBe(6);
  });

  it("tokenizes CSS/SCSS values without corrupting url(...) or #{...} interpolation", () => {
    const tokens = tokenizeCssValue(
      'url(http://example.com/a/b.png) #{$prefix}-name "hello world" calc(10px /* ) */ + 2px)',
      true
    );
    const rendered = tokens.map((t) => t.raw).join(" ");
    expect(rendered).toContain("url(http://example.com/a/b.png)");
    expect(rendered).toContain("#{$prefix}-name");
    expect(rendered).toContain('"hello world"');
    expect(tokens.some((t) => t.type === "function-open" && t.raw === "calc(")).toBe(true);
    expect(tokens.some((t) => t.type === "comment" && t.raw === "/* ) */")).toBe(true);
    expect(rendered).toContain("calc( 10px /* ) */ + 2px )");
  });

  it("throws CssSyntaxError with 1-based line and column on malformed CSS and SCSS", () => {
    try {
      parseCssSource("body {\n  color: ;\n}\n", "css");
      expect.unreachable("Expected CssSyntaxError for empty decl value");
    } catch (err) {
      expect(err).toBeInstanceOf(CssSyntaxError);
      const syntaxErr = err as CssSyntaxError;
      expect(syntaxErr.line).toBeGreaterThanOrEqual(1);
      expect(syntaxErr.column).toBeGreaterThanOrEqual(1);
    }

    try {
      parseCssSource(".unclosed {\n  color: red;\n", "scss");
      expect.unreachable("Expected CssSyntaxError for unclosed block");
    } catch (err) {
      expect(err).toBeInstanceOf(CssSyntaxError);
      const syntaxErr = err as CssSyntaxError;
      expect(syntaxErr.line).toBe(1);
    }
  });
});

import { describe, expect, it } from "vitest";
import {
  BUILT_IN_DEFAULTS,
  detectEndOfLine,
  printDocToString,
  type FormatContext,
  type ResolvedConfig
} from "@the-zone-beautiful/core";
import { parseCssSource } from "../src/css/parser.js";
import { printCssToDoc } from "../src/css/printer.js";
import { findCssEnclosingRange } from "../src/css/range.js";

async function formatCss(
  source: string,
  languageId: "css" | "scss" = "css",
  overrides: Partial<ResolvedConfig> = {}
): Promise<string> {
  const config: ResolvedConfig = {
    ...BUILT_IN_DEFAULTS,
    ...overrides,
    lineBreaks: {
      ...BUILT_IN_DEFAULTS.lineBreaks,
      ...(overrides.lineBreaks ?? {})
    }
  };
  const parsed = parseCssSource(source, languageId);
  const ctx: FormatContext = {
    source,
    languageId,
    config,
    warnings: [],
    async formatEmbedded() {
      return { ok: true, formatted: "", changed: false, languageId };
    }
  };
  const { doc, printedCommentCount } = printCssToDoc(parsed, ctx);
  expect(printedCommentCount).toBe(parsed.commentCount);
  return printDocToString(doc, config, detectEndOfLine(source));
}

describe("CSS/SCSS printer, ignore directives, and range snapping", () => {
  it("always emits a trailing semicolon on declarations including the last one", async () => {
    const out = await formatCss(".card {\n  color: red;\n  margin: 0\n}\n", "css");
    expect(out).toBe(".card {\n    color: red;\n    margin: 0;\n}\n");
  });

  it("honors lineBreaks.cssRules preserve, collapse, and expand on selectors and multi-line values", async () => {
    const src = [
      ".a,",
      ".b {",
      "  box-shadow:",
      "    0 1px 2px rgba(0, 0, 0, 0.1),",
      "    0 4px 8px rgba(0, 0, 0, 0.2);",
      "}",
      ""
    ].join("\n");

    const preserved = await formatCss(src, "css", {
      lineBreaks: { ...BUILT_IN_DEFAULTS.lineBreaks, cssRules: "preserve" }
    });
    expect(preserved).toContain(".a,\n.b {");
    expect(preserved).toContain("box-shadow:\n");

    const collapsed = await formatCss(".a,\n.b {\n  color: red;\n}\n", "css", {
      lineBreaks: { ...BUILT_IN_DEFAULTS.lineBreaks, cssRules: "collapse" }
    });
    expect(collapsed).toBe(".a, .b {\n    color: red;\n}\n");

    const expanded = await formatCss(".a, .b { color: red; }\n", "css", {
      lineBreaks: { ...BUILT_IN_DEFAULTS.lineBreaks, cssRules: "expand" }
    });
    expect(expanded).toBe(".a,\n.b {\n    color: red;\n}\n");
  });

  it("formats SCSS variables, maps, nesting, mixins, @use/@forward, @if/@else, @each/@for, and // comments", async () => {
    const scss = [
      '@use "sass:math";',
      '@forward "tokens";',
      "$palette: (",
      "  primary: #09f,",
      "  secondary: #555",
      ");",
      "// button mixin",
      "@mixin btn($size) {",
      "  font-size: #{$size}px;",
      "  &.active {",
      "    color: red;",
      "  }",
      "}",
      "@if true {",
      "  .ok { @include btn(14); }",
      "} @else {",
      "  .err { color: red; }",
      "}",
      "@each $k, $v in $palette {",
      "  .c-#{$k} { color: $v; }",
      "}",
      "@for $i from 1 through 2 {",
      "  .col-#{$i} { width: #{$i * 10}px; }",
      "}",
      ""
    ].join("\n");

    const out = await formatCss(scss, "scss");
    expect(out).toContain("// button mixin\n");
    expect(out).toContain("  &.active {\n" .replace("  ", "    "));
    expect(out).toContain("font-size: #{$size}px;");
    expect(out).toContain("} @else {");

    const allman = await formatCss(
      "@if true {\n  .a { color: red; }\n} @else {\n  .b { color: blue; }\n}\n",
      "scss",
      { placeOpenBraceOnNewLine: true }
    );
    expect(allman).toContain("}\n@else\n{");
  });

  it("handles quotes (except @charset), maxBlankLines, preserveEdgeBlankLines, and tzone-ignore", async () => {
    const css = [
      "",
      '@charset "utf-8";',
      ".q { content: 'hi'; }",
      "",
      "",
      "",
      "/* tzone-ignore */",
      ".raw   {   color:   red  }",
      "/* tzone-ignore-start */",
      ".blk  {  margin: 0  }",
      "/* tzone-ignore-end */",
      ""
    ].join("\n");

    const out = await formatCss(css, "css", {
      quotes: "single",
      maxBlankLines: 1,
      preserveEdgeBlankLines: true
    });
    expect(out.startsWith("\n@charset \"utf-8\";")).toBe(true);
    expect(out).toContain("content: 'hi';");
    expect(out).toContain(".raw   {   color:   red  }");
    expect(out).toContain(".blk  {  margin: 0  }");
    expect(out).not.toContain("\n\n\n");
  });

  it("preserves inline raw comments across selectors, values, and at-rule params and snaps enclosing range", async () => {
    const scss = [
      ".a /* raw-sel */,",
      ".b {",
      "  color: red /* raw-val */ !important;",
      "}",
      "@media /* raw-param */ screen {",
      "  .c { margin: 0; }",
      "}",
      ""
    ].join("\n");

    const out = await formatCss(scss, "scss");
    expect(out).toContain("/* raw-sel */");
    expect(out).toContain("/* raw-val */");
    expect(out).toContain("/* raw-param */");

    const parsed = parseCssSource(scss, "scss");
    const colorIdx = scss.indexOf("color");
    const match = findCssEnclosingRange(parsed, colorIdx, colorIdx + 5, scss);
    expect(match).not.toBeNull();
    expect(scss.slice(match!.startOffset, match!.endOffset)).toContain(".a /* raw-sel */");
  });

  it("formats quotes inside url()/format(), preserves ) in function comments, and re-indents multiline functions", async () => {
    const css = [
      "@font-face {",
      "  src: url('font.woff2') format('woff2'), url(https://example.com/a.png);",
      "}",
      ".grad {",
      "  width: calc(10px /* ) */ + 5px);",
      "  background: linear-gradient(",
      "        to right,",
      "      red,",
      "  blue",
      "    );",
      "}",
      ""
    ].join("\n");

    const outDouble = await formatCss(css, "css", { quotes: "double" });
    expect(outDouble).toContain('url("font.woff2") format("woff2"), url(https://example.com/a.png)');
    expect(outDouble).toContain("width: calc(10px /* ) */ + 5px);");
    expect(outDouble).toContain(
      [
        "    background: linear-gradient(",
        "        to right,",
        "        red,",
        "        blue",
        "    );"
      ].join("\n")
    );
    expect(await formatCss(outDouble, "css", { quotes: "double" })).toBe(outDouble);

    const outSingle = await formatCss(outDouble, "css", { quotes: "single" });
    expect(outSingle).toContain("url('font.woff2') format('woff2'), url(https://example.com/a.png)");
  });

  it("keeps SCSS // comments safe under cssRules: collapse and preserves unbalanced ) in multiline custom properties", async () => {
    const scssWithLineComment = [
      ".a {",
      "  padding: 10px // top",
      "    20px;",
      "  color: red // end",
      "  ;",
      "}",
      "$map: (",
      "  a: 1, // one",
      "  b: 2",
      ");",
      ""
    ].join("\n");

    const collapsed = await formatCss(scssWithLineComment, "scss", {
      lineBreaks: { ...BUILT_IN_DEFAULTS.lineBreaks, cssRules: "collapse" }
    });
    expect(collapsed).toContain("// top\n");
    expect(collapsed).toContain("20px;");
    expect(collapsed).toContain("color: red // end\n");
    expect(collapsed).toContain(";");
    expect(collapsed).toContain("// one\n");
    expect(
      await formatCss(collapsed, "scss", {
        lineBreaks: { ...BUILT_IN_DEFAULTS.lineBreaks, cssRules: "collapse" }
      })
    ).toBe(collapsed);

    const unbalancedCss = [
      ".a {",
      "  --raw:",
      "    ) foo;",
      "  --raw-after: alpha",
      "    ) beta;",
      "}",
      ""
    ].join("\n");

    const formattedUnbalanced = await formatCss(unbalancedCss, "css");
    expect(formattedUnbalanced).toContain(") foo;");
    expect(formattedUnbalanced).toContain("alpha");
    expect(formattedUnbalanced).toContain(") beta;");
    expect(await formatCss(formattedUnbalanced, "css")).toBe(formattedUnbalanced);

    const scssParenLineComment = "$x: (1 // nota\n);\n";
    const preservedParen = await formatCss(scssParenLineComment, "scss");
    expect(preservedParen).toContain("// nota\n");
    expect(preservedParen).toContain(");");
    expect(await formatCss(preservedParen, "scss")).toBe(preservedParen);

    const collapsedParen = await formatCss(scssParenLineComment, "scss", {
      lineBreaks: { ...BUILT_IN_DEFAULTS.lineBreaks, cssRules: "collapse" }
    });
    expect(collapsedParen).toContain("// nota\n");
    expect(collapsedParen).toContain(");");
    expect(
      await formatCss(collapsedParen, "scss", {
        lineBreaks: { ...BUILT_IN_DEFAULTS.lineBreaks, cssRules: "collapse" }
      })
    ).toBe(collapsedParen);
  });
});

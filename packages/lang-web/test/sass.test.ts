import { describe, expect, it } from "vitest";
import { compileString } from "sass";
import { BUILT_IN_DEFAULTS, formatDocument, FormatterRegistry, type ResolvedConfig } from "@the-zone-beautiful/core";
import { webLanguagePlugins } from "../src/index.js";

const registry = new FormatterRegistry();
for (const plugin of webLanguagePlugins) {
  registry.register(plugin);
}

const run = (source: string, overrides: Partial<ResolvedConfig> = {}) =>
  formatDocument(registry, { source, filePath: "a.sass", config: { ...BUILT_IN_DEFAULTS, ...overrides } });

const css = (source: string): string => compileString(source, { syntax: "indented", logger: { warn() {} } }).css;

/** Formats, and checks that a second pass changes nothing and that Sass compiles both to the same CSS. */
async function format(source: string, overrides: Partial<ResolvedConfig> = {}): Promise<string> {
  const first = await run(source, overrides);
  if (!first.ok) {
    throw new Error(`${first.error.code}: ${first.error.message}`);
  }
  const second = await run(first.formatted, overrides);
  expect(second.ok && second.formatted).toBe(first.formatted);
  expect(css(first.formatted)).toBe(css(source));
  return first.formatted;
}

const lines = (...rows: string[]): string => rows.join("\n") + "\n";

describe("indented Sass", () => {
  it("reindents by nesting, tidies spaced colons and clamps blank lines", async () => {
    const source = lines(
      ".card",
      "      color:   red   ",
      "      &:hover",
      "            color : blue",
      "",
      "",
      "",
      "      .title",
      "            margin:0 auto"
    );
    expect(await format(source)).toBe(
      lines(".card", "    color: red", "    &:hover", "        color: blue", "", "    .title", "        margin:0 auto")
    );
  });

  it.each([
    ["a colon without a space", lines(".a", "    display:none", "    p :red", "    b: c")],
    ["a selector with nested lines", lines(".a", "    font: bold", "        size: 1px", "    b:  hover", "        c: d")],
    ["custom properties", lines(".a", "    --x:   { y }")],
    ["a selector list", lines(".a,", ".b", "    c: d")],
    ["an ignored block", lines("// tzone-ignore", ".a", "    color:   red", ".b", "    c: d")],
    ["an ignored range", lines("/* tzone-ignore-start */", ".a", "    color:   red", "/* tzone-ignore-end */")]
  ])("leaves %s as written", async (_name, source) => {
    expect(await format(source)).toBe(source);
  });

  it("moves a comment with the lines under it, keeping their relative indentation", async () => {
    const source = lines(".a", "  // note:   one   ", "       still:   the comment", "", "     and this", "  b: c", "  /* loud", "     text */");
    expect(await format(source)).toBe(
      lines(".a", "    // note:   one   ", "         still:   the comment", "", "       and this", "    b: c", "    /* loud", "       text */")
    );
  });

  it("keeps every blank line inside a comment", async () => {
    const source = lines("/*", "   one", "", "", "", "   two", "   */", ".a", "    b: c");
    expect(await format(source, { maxBlankLines: 0 })).toBe(source);
  });

  it("keeps a comment at the margin, and what Sass counts as part of it", async () => {
    const source = lines(".a", "  color: red", "//  margin: 0", "  padding: 0");
    expect(await format(source)).toBe(lines(".a", "    color: red", "//  margin: 0", "  padding: 0"));
  });

  it("keeps lines inside open brackets aligned with their first line", async () => {
    const source = lines("$map : (a: 1,", "       b: 2)", ".a", "  @include x((url: url(//a.b/c),", "      d: ')'))", "@mixin x($v)", "  e: map-get($v, d)");
    const out = await run(source);
    expect(out.ok && out.formatted).toBe(
      lines("$map: (a: 1,", "       b: 2)", ".a", "    @include x((url: url(//a.b/c),", "        d: ')'))", "@mixin x($v)", "    e: map-get($v, d)")
    );
  });

  it("follows tabWidth and useTabs, including inside comments", async () => {
    const source = lines(".a", "  /* one", "     two */", "  .b", "    c: d");
    expect(await format(source, { tabWidth: 2 })).toBe(source);
    // One character for one inside a comment: Sass copies the indentation into the CSS.
    expect(await format(source, { useTabs: true })).toBe(lines(".a", "\t/* one", "\t\t\t\ttwo */", "\t.b", "\t\tc: d"));
  });

  it("applies the blank line, line ending and final newline settings", async () => {
    const source = "\r\n\r\n.a\r\n  b: c\r\n\r\n";
    expect(await format(source)).toBe(".a\r\n    b: c\r\n");
    expect(await format(source, { preserveEdgeBlankLines: true })).toBe("\r\n.a\r\n    b: c\r\n\r\n");
    expect(await format(".a\n  b: c", { insertFinalNewline: false, endOfLine: "crlf" })).toBe(".a\r\n    b: c");
    expect(await format("\uFEFF// x\n.a\n  b: c\n")).toBe("\uFEFF// x\n.a\n    b: c\n");
    expect(await format("")).toBe("");
    expect(await format("a\n  b: c\n\n\n", { preserveEdgeBlankLines: true, insertFinalNewline: false })).toBe("a\n    b: c");
  });

  it.each([
    ["mixed tabs and spaces", ".a\n\tb: c\n.d\n  e: f\n"],
    ["a dedent to no open level", ".a\n    b: c\n  d: e\n"],
    ["an indented first line", "  .a\n    b: c\n"],
    ["a bracket never closed", "$m: (a: 1\n"]
  ])("refuses %s and leaves the file alone", async (_name, source) => {
    const result = await run(source);
    expect(result.ok).toBe(false);
    expect(result.formatted).toBe(source);
  });
});

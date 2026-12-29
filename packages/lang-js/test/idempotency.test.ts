import { describe, expect, it } from "vitest";
import {
  BUILT_IN_DEFAULTS,
  formatDocument,
  FormatterRegistry,
  type ResolvedConfig
} from "@the-zone-beautiful/core";
import { jsLanguagePlugin } from "../src/index.js";

const registry = new FormatterRegistry();
registry.register(jsLanguagePlugin);

/** Formats twice and checks the second pass changes nothing. */
async function format(source: string, overrides: Partial<ResolvedConfig> = {}): Promise<string> {
  const run = (code: string) =>
    formatDocument(registry, {
      source: code,
      filePath: "test.ts",
      config: { ...BUILT_IN_DEFAULTS, ...overrides }
    });
  const first = await run(source);
  if (!first.ok) {
    throw new Error(`${first.error.code}: ${first.error.message}`);
  }
  const second = await run(first.formatted);
  expect(second.ok && second.formatted).toBe(first.formatted);
  return first.formatted;
}

const lines = (...rows: string[]): string => rows.join("\n") + "\n";

describe("a semicolon that opens a line belongs to what follows it", () => {
  it.each([
    [lines('import b from "b"', "[1].map(String);"), lines('import b from "b"', ";[1].map(String);")],
    [lines("const a = b", ";[1].map(String)"), lines("const a = b", ";[1].map(String)")],
    [lines("if (x) y()", ";(z || w).go()"), lines("if (x)", "    y()", ";(z || w).go()")],
    [lines("function f() {", "    a()", "    ;[1].map(b)", "}"), lines("function f() {", "    a()", "    ;[1].map(b)", "}")]
  ])("keeps %j stable when preserving semicolons", async (input, expected) => {
    expect(await format(input, { semicolons: "preserve" })).toBe(expected);
  });

  it.each(["remove", "preserve"] as const)("keeps the blank line before a comment (%s)", async (semicolons) => {
    const source = lines('import "b"', "", "// section", ";[1].map(String)");
    expect(await format(source, { semicolons })).toBe(source);
  });

  it("is still printed at the end of the statement above when inserting semicolons", async () => {
    expect(await format(lines("a()", ";[1].map(b)"))).toBe(lines("a();", "[1].map(b);"));
  });

  it("is still there before an ignored statement", async () => {
    const source = lines("foo()", "// tzone-ignore", ";[1].map(String)");
    expect(await format(source, { semicolons: "remove" })).toBe(source);
    const range = lines("foo()", "// tzone-ignore-start", ";[1].map(String)", "// tzone-ignore-end");
    expect(await format(range, { semicolons: "preserve" })).toBe(range);
  });

  it.each(["insert", "preserve", "remove"] as const)("lets a comment before it stay between the lines (%s)", async (semicolons) => {
    const out = await format(lines("if (x) y()", "// c", ";debugger", "// d", ";z()"), { semicolons });
    expect(out.replace(/;/g, "")).toBe(lines("if (x)", "    y()", "// c", "debugger", "// d", "z()"));
  });

  it("does not add one after a declaration closed by its own brace", async () => {
    const source = lines("// tzone-ignore", "class  A {}", "// tzone-ignore", "-g");
    expect(await format(source, { semicolons: "remove" })).toBe(source);
  });

  it("is left alone when it is the body of a loop", async () => {
    const source = lines("while (next())", ";[1].map(String)");
    expect(await format(source, { semicolons: "preserve" })).toContain("while (next())");
  });
});

describe("a long object type written on one line", () => {
  const source = lines(
    "export function collect(",
    "    bounds?: { readonly start?: number | null | undefined; readonly end?: number | null | undefined }",
    "): void {}"
  );

  it.each([
    ["insert", ";"],
    ["remove", ""]
  ] as const)("breaks between its members in one pass (%s)", async (semicolons, semi) => {
    expect(await format(source, { semicolons })).toBe(
      lines(
        "export function collect(",
        "    bounds?: {",
        `        readonly start?: number | null | undefined${semi}`,
        `        readonly end?: number | null | undefined${semi}`,
        "    }",
        "): void {}"
      )
    );
  });

  it("stays on one line when it fits", async () => {
    const short = lines("let a: { b: string; c: number; };");
    expect(await format(short)).toBe(short);
  });
});

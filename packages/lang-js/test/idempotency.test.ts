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

describe("a stray semicolon", () => {
  it("leaves no blank line in a switch case that only holds it", async () => {
    expect(await format(lines("switch (s) {", "case 1:", ";", "case 2:", "a();", "}"))).toBe(
      lines("switch (s) {", "    case 1:", "    case 2:", "        a();", "}")
    );
    expect(await format(lines("switch (s) {", "case 1:", "// why", ";", "}"))).toBe(
      lines("switch (s) {", "    case 1:", "    // why", "}")
    );
    expect(await format(lines("switch (s) {", "case 1:", "a();", "// why", ";", "}"))).toBe(
      lines("switch (s) {", "    case 1:", "        a();", "    // why", "}")
    );
  });

  it("is not part of a tzone-ignore range that it opens", async () => {
    const source = lines("// tzone-ignore-start", ";if (x) y()", "// tzone-ignore-end");
    expect(await format(source)).toBe(lines("// tzone-ignore-start", "if (x) y()", "// tzone-ignore-end"));
  });

  it("keeps a comment between a tag and its template on its own line", async () => {
    const source = lines("-g", "// why", "`t`.trim();");
    expect(await format(source)).toBe(source);
  });

  it("does not own the comment written before it", async () => {
    expect(await format(lines("class A {}", "// about", ";a()"))).toBe(
      lines("class A {}", "// about", "a();")
    );
    expect(await format(lines("class A {}", "// tzone-ignore", ";a  ()"))).toBe(
      lines("class A {}", "// tzone-ignore", "a  ()")
    );
    expect(await format(lines("{", "/* c */ ;", "}"))).toBe(lines("{", "    /* c */", "}"));
  });
});

describe("comments between a keyword and its semicolon", () => {
  it.each([
    [lines("debugger /* c */;"), lines("debugger /* c */;")],
    [lines("for (;;) {", "break /* c */;", "}"), lines("for (; ; ) {", "    break /* c */;", "}")],
    [lines("for (;;) {", "continue /* c */;", "}"), lines("for (; ; ) {", "    continue /* c */;", "}")],
    [lines("do a(); while (b) /* c */;"), lines("do", "    a();", "while (b) /* c */;")]
  ])("are printed (%j)", async (input, expected) => {
    expect(await format(input)).toBe(expected);
  });

  it("are not lost before an else, or before a loop", async () => {
    await format(lines("if (x) debugger // c", ";else y()"));
    await format(lines("do a() /* c */", ";while (b)"));
    expect(await format(lines("debugger", "/* c */ ;while (n())", "x()"))).toBe(
      lines("debugger;", "/* c */ while (n())", "    x();")
    );
  });
});

describe("a number read with [ ]", () => {
  it("is not wrapped in parentheses, so a comment before the bracket stays put", async () => {
    expect(await format(lines("x = 1[0];"))).toBe(lines("x = 1[0];"));
    expect(await format(lines("x = (1).toString();"))).toBe(lines("x = (1).toString();"));
    await format(lines("const v = 1 // c", "[1].map(f);"));
  });
});

describe("semicolons between class members", () => {
  const members = ["[sym]() {}", "*gen() {}", "*[Symbol.iterator]() {}", "in", "instanceof() {}"];
  const fields = ["a = 1", "#a = 1", "accessor a = 1"];

  it.each(fields.flatMap((field) => members.map((member) => [field, member])))(
    "keeps %s before %s the same when formatted again",
    async (field, member) => {
      const source = lines("class Foo {", `    ${field};`, "", "    // note", `    ${member}`, "}");
      const removed = await format(source, { semicolons: "remove" });
      expect(removed).toBe(lines("class Foo {", `    ${field}`, "", "    // note", `    ;${member}`, "}"));
      expect(await format(removed, { semicolons: "preserve" })).toBe(removed);
    }
  );

  it.each(["get", "set", "static"])("keeps the semicolon a field named %s needs", async (name) => {
    const source = lines("class A {", `    ${name};`, "    b(value) {}", "}");
    for (const semicolons of ["remove", "preserve"] as const) {
      expect(await format(source, { semicolons })).toBe(source);
    }
  });
});

it.each(["case 1:", "default:"])("keeps a comment on the line of an empty `%s` followed by a stray semicolon", async (label) => {
  const out = await format(lines("switch (s) {", `${label} // inline`, ";", "case 2:", "a();", "}"));
  expect(out).toBe(lines("switch (s) {", `    ${label} // inline`, "    case 2:", "        a();", "}"));
});

it.each(["get", "set"])("keeps the semicolon an interface member named %s needs", async (name) => {
  const source = lines("interface A {", `    ${name};`, "    b(value): void", "}");
  expect(await format(source, { semicolons: "remove" })).toBe(source);
});

describe("semicolons a member cannot lose", () => {
  it.each(["get", "set", "static"])("keeps it after an optional field named %s", async (name) => {
    const source = lines("class A {", `    ${name}?;`, "    b(value) {}", "}");
    expect(await format(source, { semicolons: "remove" })).toBe(source);
  });

  it.each(["a", "a?", "new", "readonly a"])("keeps it after `%s` when a call signature follows", async (member) => {
    for (const signature of ["(): void", "<T>(x: T): void"]) {
      const source = lines("interface A {", `    ${member};`, `    ${signature}`, "}");
      expect(await format(source, { semicolons: "remove" })).toBe(source);
    }
  });
});

it("keeps the semicolon after `global`, which would otherwise turn the block below into a declaration", async () => {
  const source = lines("global;", "{", "    y()", "}");
  expect(await format(source, { semicolons: "remove" })).toBe(source);
});

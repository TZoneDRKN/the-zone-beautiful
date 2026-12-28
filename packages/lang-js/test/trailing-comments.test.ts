import { describe, expect, it } from "vitest";
import { BUILT_IN_DEFAULTS, formatDocument, FormatterRegistry } from "@the-zone-beautiful/core";
import { jsLanguagePlugin } from "../src/index.js";

const registry = new FormatterRegistry();
registry.register(jsLanguagePlugin);

async function format(source: string, filePath = "test.ts"): Promise<string> {
  const run = (code: string) =>
    formatDocument(registry, { source: code, filePath, config: BUILT_IN_DEFAULTS });
  const first = await run(source);
  if (!first.ok) {
    throw new Error(`${first.error.code}: ${first.error.message}`);
  }
  const second = await run(first.formatted);
  expect(second.ok && second.formatted).toBe(first.formatted);
  return first.formatted;
}

describe("line comments after a comma stay with the item they follow", () => {
  it.each([
    ["const o = {\n  a: 1, // one\n  b: 2, // two\n};\n", "const o = {\n    a: 1, // one\n    b: 2, // two\n};\n"],
    ["foo(a, // first\n  b);\n", "foo(\n    a, // first\n    b\n);\n"],
    ["enum E {\n  A = 1, // a\n  B = 2 // b\n}\n", "enum E {\n    A = 1, // a\n    B = 2, // b\n}\n"],
    [
      "import {\n  a, // x\n  b, // y\n} from 'm';\n",
      'import {\n    a, // x\n    b, // y\n} from "m";\n'
    ]
  ])("keeps %j", async (input, expected) => {
    expect(await format(input)).toBe(expected);
  });

  it("breaks type parameters one per line instead of swallowing the next entry", async () => {
    expect(await format("function f<\n  A, // a\n  B // b\n>() {}\n")).toBe(
      "function f<\n    A, // a\n    B // b\n>() {}\n"
    );
  });
});

describe("comments keep their owner across repeated formatting", () => {
  it.each([
    ["if (a ||\n    b // why\n) {\n  go();\n}\n", "if (a ||\n    b // why\n) {\n    go();\n}\n"],
    ["x = a ?? /* @__PURE__ */ new Date().getTime();\n", "x = a ?? /* @__PURE__ */ new Date().getTime();\n"],
    ["x = a./* c */b;\n", "x = a./* c */ b;\n"]
  ])("formats %j idempotently", async (input, expected) => {
    expect(await format(input)).toBe(expected);
  });
});

describe("conditional types keep the layout and the comments they were written with", () => {
  it.each([
    ["type A<T> = T extends string ? 1 : 2;\n", "type A<T> = T extends string ? 1 : 2;\n"],
    [
      "type A<T> = T extends string // is string\n  ? 1\n  : 2;\n",
      "type A<T> = T extends string // is string\n    ? 1\n    : 2;\n"
    ],
    [
      "type A<T> = T extends string ? 1 // one\n  : 2; // two\n",
      "type A<T> = T extends string\n    ? 1 // one\n    : 2; // two\n"
    ],
    [
      "type A<T> = T extends (infer U)[]\n  ? U\n  : never;\n",
      "type A<T> = T extends (infer U)[]\n    ? U\n    : never;\n"
    ]
  ])("formats %j", async (input, expected) => {
    expect(await format(input)).toBe(expected);
  });
});

describe("a comment after a parenthesized argument is printed once", () => {
  it.each([
    "foo((() => {\n  x();\n}) /* c */);\n",
    "foo(a, ({\n  b: 1\n}) /* c */);\n",
    "a.b().c((() => {\n  x();\n}) /* c */);\n"
  ])("formats %j", async (input) => {
    const first = await format(input);
    expect(first).toContain("/* c */");
    expect(await format(first)).toBe(first);
  });
});

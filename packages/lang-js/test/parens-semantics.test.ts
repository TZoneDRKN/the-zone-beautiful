import { describe, expect, it } from "vitest";
import { BUILT_IN_DEFAULTS, formatDocument, FormatterRegistry } from "@the-zone-beautiful/core";
import { jsLanguagePlugin } from "../src/index.js";

const registry = new FormatterRegistry();
registry.register(jsLanguagePlugin);

async function format(source: string): Promise<string> {
  const result = await formatDocument(registry, {
    source,
    languageId: "javascript",
    filePath: "test.js",
    config: BUILT_IN_DEFAULTS
  });
  if (!result.ok) {
    throw new Error(`${result.error.code}: ${result.error.message}`);
  }
  return result.formatted;
}

describe("parentheses that change meaning when dropped", () => {
  it.each([
    ["x = {k: (a, b)};\n", "x = { k: (a, b) };\n"],
    ["x = {[(a, b)]: 1};\n", "x = { [(a, b)]: 1 };\n"],
    ["x = c ? (a(), b) : d;\n", "x = c ? (a(), b) : d;\n"],
    ["x = 1 + (2 + '3');\n", 'x = 1 + (2 + "3");\n'],
    ["x = a * (b * c);\n", "x = a * (b * c);\n"]
  ])("keeps the parentheses in %j", async (input, expected) => {
    expect(await format(input)).toBe(expected);
  });

  it("keeps the parentheses around a sequence used as a computed class member key", async () => {
    expect(await format("class A { [(a, b)]() {} }\n")).toBe("class A {\n    [(a, b)]() {}\n}\n");
  });
});

describe("declarations and enums", () => {
  it.each([
    ["var a=1,b=2;\n", "var a = 1, b = 2;\n"],
    ["var a = 1,\n    b = 2;\n", "var a = 1,\n    b = 2;\n"],
    ["for (var i=0,n=3;i<n;i++) {}\n", "for (var i = 0, n = 3; i < n; i++) {}\n"],
    ["let x = // why\n  5;\n", "let x =\n    // why\n    5;\n"]
  ])("formats %j", async (input, expected) => {
    expect(await format(input)).toBe(expected);
  });

  it("adds the trailing comma to a multi-line enum when trailingComma allows it", async () => {
    const result = await formatDocument(registry, {
      source: "enum E {\n  A = 1,\n  B\n}\n",
      languageId: "typescript",
      filePath: "test.ts",
      config: BUILT_IN_DEFAULTS
    });
    expect(result.ok && result.formatted).toBe("enum E {\n    A = 1,\n    B,\n}\n");
  });
});

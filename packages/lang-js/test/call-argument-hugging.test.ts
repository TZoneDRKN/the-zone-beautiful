import { describe, expect, it } from "vitest";
import { BUILT_IN_DEFAULTS, formatDocument, FormatterRegistry } from "@the-zone-beautiful/core";
import { jsLanguagePlugin } from "../src/index.js";

const registry = new FormatterRegistry();
registry.register(jsLanguagePlugin);

async function format(source: string): Promise<string> {
  const run = (code: string) =>
    formatDocument(registry, { source: code, filePath: "test.ts", config: BUILT_IN_DEFAULTS });
  const first = await run(source);
  if (!first.ok) {
    throw new Error(`${first.error.code}: ${first.error.message}`);
  }
  const second = await run(first.formatted);
  expect(second.ok && second.formatted).toBe(first.formatted);
  return first.formatted;
}

describe("call arguments hug a multi-line callback, object or array", () => {
  it.each([
    ["arr.map(x => {\n  return x;\n});\n", "arr.map((x) => {\n    return x;\n});\n"],
    ["setTimeout(() => {\n  go();\n}, 100);\n", "setTimeout(() => {\n    go();\n}, 100);\n"],
    ["fetch(url, {\n  method: 'POST'\n});\n", 'fetch(url, {\n    method: "POST",\n});\n'],
    ["new Promise((res) => {\n  go(res);\n});\n", "new Promise((res) => {\n    go(res);\n});\n"],
    ["foo(bar(() => {\n  go();\n}));\n", "foo(bar(() => {\n    go();\n}));\n"]
  ])("hugs %j", async (input, expected) => {
    expect(await format(input)).toBe(expected);
  });

  it.each([
    ["foo(\n  a,\n  () => {\n    go();\n  }\n);\n"],
    ["foo(() => {\n  a();\n}, () => {\n  b();\n});\n"],
    ["foo(a, // note\n  () => {\n  go();\n});\n"]
  ])("keeps the arguments expanded for %j", async (input) => {
    expect(await format(input)).toMatch(/^foo\(\n/);
  });
});

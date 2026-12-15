import { describe, expect, it } from "vitest";
import { BUILT_IN_DEFAULTS, detectEndOfLine, printDocToString, type ResolvedConfig } from "@the-zone-beautiful/core";
import { attachCommentsSingleOwner } from "../src/comments.js";
import { parseJsSource } from "../src/parser.js";
import { printAstToDoc } from "../src/printer/index.js";

function formatJs(
  source: string,
  overrides: Partial<ResolvedConfig> = {},
  languageId: "javascript" | "typescript" = "javascript"
): string {
  const config: ResolvedConfig = {
    ...BUILT_IN_DEFAULTS,
    ...overrides,
    lineBreaks: {
      ...BUILT_IN_DEFAULTS.lineBreaks,
      ...(overrides.lineBreaks ?? {})
    }
  };
  const parsed = parseJsSource(source, languageId);
  const { attachments, comments, totalCount } = attachCommentsSingleOwner(parsed.file);
  const { doc, printedCommentCount } = printAstToDoc(
    { file: parsed.file, comments, attachments, totalCount, usedLegacyDecorators: parsed.usedLegacyDecorators },
    source,
    config,
    languageId
  );
  expect(printedCommentCount).toBe(totalCount);
  return printDocToString(doc, config, detectEndOfLine(source));
}

describe("Container preserveBreak, trailingComma, chains, ternaries & alignment", () => {
  it("expands 1 item per line under preserve when source breaks, collapses under collapse, and expands under expand", () => {
    const multiObj = "const o = { a: 1, b: 2,\n  c: 3 };\n";
    expect(
      formatJs(multiObj, {
        trailingComma: "none",
        lineBreaks: { ...BUILT_IN_DEFAULTS.lineBreaks, objectLiteral: "preserve" }
      })
    ).toBe("const o = {\n    a: 1,\n    b: 2,\n    c: 3\n};\n");
    expect(
      formatJs(multiObj, {
        trailingComma: "none",
        lineBreaks: { ...BUILT_IN_DEFAULTS.lineBreaks, objectLiteral: "collapse" }
      })
    ).toBe("const o = { a: 1, b: 2, c: 3 };\n");
    expect(
      formatJs("const o = { a: 1, b: 2 };\n", {
        trailingComma: "none",
        lineBreaks: { ...BUILT_IN_DEFAULTS.lineBreaks, objectLiteral: "expand" }
      })
    ).toBe("const o = {\n    a: 1,\n    b: 2\n};\n");

    const multiArr = "const a = [1, 2,\n3];\n";
    expect(formatJs(multiArr, { trailingComma: "none" })).toBe("const a = [\n    1,\n    2,\n    3\n];\n");
    expect(
      formatJs(multiArr, {
        trailingComma: "none",
        lineBreaks: { ...BUILT_IN_DEFAULTS.lineBreaks, arrayLiteral: "collapse" }
      })
    ).toBe("const a = [1, 2, 3];\n");

    const multiParams = "function f(a,\nb) { return a + b; }\n";
    expect(formatJs(multiParams)).toContain("function f(\n    a,\n    b\n)");
    expect(formatJs(multiParams, { lineBreaks: { ...BUILT_IN_DEFAULTS.lineBreaks, functionParams: "collapse" } })).toContain(
      "function f(a, b)"
    );

    const multiCall = "foo(1,\n2);\n";
    expect(formatJs(multiCall)).toBe("foo(\n    1,\n    2\n);\n");
    expect(formatJs(multiCall, { lineBreaks: { ...BUILT_IN_DEFAULTS.lineBreaks, callArgs: "collapse" } })).toBe(
      "foo(1, 2);\n"
    );

    const multiImport = 'import { alpha,\nbeta } from "pkg";\n';
    expect(formatJs(multiImport, { trailingComma: "none" })).toBe(
      'import {\n    alpha,\n    beta\n} from "pkg";\n'
    );
    expect(
      formatJs(multiImport, {
        trailingComma: "none",
        lineBreaks: { ...BUILT_IN_DEFAULTS.lineBreaks, imports: "collapse" }
      })
    ).toBe('import { alpha, beta } from "pkg";\n');
  });

  it("applies bracketSpacing across objects, destructuring, imports, and named exports", () => {
    const code = [
      'import { a, b } from "m";',
      "const { x, y } = obj;",
      "const o = { k: 1 };",
      "export { x, y };"
    ].join("\n");

    expect(formatJs(code, { bracketSpacing: false })).toBe(
      ['import {a, b} from "m";', "const {x, y} = obj;", "const o = {k: 1};", "export {x, y};", ""].join(
        "\n"
      )
    );
    expect(formatJs(code, { bracketSpacing: true })).toBe(
      ['import { a, b } from "m";', "const { x, y } = obj;", "const o = { k: 1 };", "export { x, y };", ""].join(
        "\n"
      )
    );
  });

  it("enforces trailingComma across es5, all, none, preserve and never adds trailing comma after RestElement", () => {
    const obj = "const o = {\n    a: 1,\n    b: 2\n};\n";
    expect(formatJs(obj, { trailingComma: "es5" })).toBe("const o = {\n    a: 1,\n    b: 2,\n};\n");
    expect(formatJs("const o = {\n    a: 1,\n    b: 2,\n};\n", { trailingComma: "none" })).toBe(
      "const o = {\n    a: 1,\n    b: 2\n};\n"
    );
    expect(formatJs("const o = {\n    a: 1,\n    b: 2,\n};\n", { trailingComma: "preserve" })).toBe(
      "const o = {\n    a: 1,\n    b: 2,\n};\n"
    );
    expect(formatJs(obj, { trailingComma: "preserve" })).toBe(obj);

    // RestElement in destructuring/params must never receive trailing comma even under "all"
    const restParam = "function f(\n    a,\n    ...rest\n) {\n    return rest;\n}\n";
    expect(formatJs(restParam, { trailingComma: "all" })).toBe(restParam);

    const restDestruct = "const [\n    first,\n    ...others\n] = list;\n";
    expect(formatJs(restDestruct, { trailingComma: "all" })).toBe(restDestruct);

    // Non-rest params get trailing comma under "all"
    const normParam = "function g(\n    a,\n    b\n) {\n    return a;\n}\n";
    expect(formatJs(normParam, { trailingComma: "all" })).toBe(
      "function g(\n    a,\n    b,\n) {\n    return a;\n}\n"
    );
  });

  it("preserves multi-line methodChains and nested ternaries", () => {
    const chain = "const res = items\n  .filter(Boolean)\n  .map((x) => x * 2);\n";
    expect(formatJs(chain)).toBe("const res = items\n    .filter(Boolean)\n    .map((x) => x * 2);\n");
    expect(
      formatJs(chain, { lineBreaks: { ...BUILT_IN_DEFAULTS.lineBreaks, methodChains: "collapse" } })
    ).toBe("const res = items.filter(Boolean).map((x) => x * 2);\n");

    const nestedTernary = "const label = a\n  ? 'yes'\n  : b\n    ? 'maybe'\n    : 'no';\n";
    expect(formatJs(nestedTernary, { quotes: "single" })).toBe(
      "const label = a\n    ? 'yes'\n    : b\n        ? 'maybe'\n        : 'no';\n"
    );
  });

  it("aligns object properties (colon/value) in contiguous groups and resets at boundaries", () => {
    const src = [
      "const cfg = {",
      "  id: 1,",
      "  longName: 2,",
      "",
      "  short: 3,",
      "  // break comment",
      "  anotherLong: 4,",
      "  ...rest,",
      "  shorthand,",
      "  [computed]: 5,",
      "  nested: {",
      "    x: 1",
      "  },",
      "  tailA: 6,",
      "  tailLongB: 7",
      "};",
      ""
    ].join("\n");

    expect(formatJs(src, { alignObjectProperties: "colon", trailingComma: "none" })).toBe(
      [
        "const cfg = {",
        "    id      : 1,",
        "    longName: 2,",
        "",
        "    short: 3,",
        "    // break comment",
        "    anotherLong: 4,",
        "    ...rest,",
        "    shorthand,",
        "    [computed]: 5,",
        "    nested: {",
        "        x: 1",
        "    },",
        "    tailA    : 6,",
        "    tailLongB: 7",
        "};",
        ""
      ].join("\n")
    );

    expect(formatJs(src, { alignObjectProperties: "value", trailingComma: "none" })).toBe(
      [
        "const cfg = {",
        "    id:       1,",
        "    longName: 2,",
        "",
        "    short: 3,",
        "    // break comment",
        "    anotherLong: 4,",
        "    ...rest,",
        "    shorthand,",
        "    [computed]: 5,",
        "    nested: {",
        "        x: 1",
        "    },",
        "    tailA:     6,",
        "    tailLongB: 7",
        "};",
        ""
      ].join("\n")
    );
  });
});

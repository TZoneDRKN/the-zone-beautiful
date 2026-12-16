import { describe, expect, it } from "vitest";
import {
  BUILT_IN_DEFAULTS,
  formatDocument,
  FormatterRegistry,
  type LanguageId,
  type ResolvedConfig
} from "@the-zone-beautiful/core";
import { jsLanguagePlugin } from "../src/index.js";

const registry = new FormatterRegistry();
registry.register(jsLanguagePlugin);

async function runFormat(
  source: string,
  overrides: Partial<ResolvedConfig> = {},
  languageId: LanguageId = "typescript",
  filePath = "test.ts"
): Promise<string> {
  const config: ResolvedConfig = {
    ...BUILT_IN_DEFAULTS,
    ...overrides,
    lineBreaks: {
      ...BUILT_IN_DEFAULTS.lineBreaks,
      ...(overrides.lineBreaks ?? {})
    }
  };
  const first = await formatDocument(registry, { source, languageId, filePath, config });
  expect(first.ok, first.ok ? undefined : `${first.error.code}: ${first.error.message}`).toBe(true);
  if (!first.ok) {
    throw new Error(first.error.message);
  }
  const second = await formatDocument(registry, {
    source: first.formatted,
    languageId,
    filePath,
    config
  });
  expect(second.ok, second.ok ? undefined : `${second.error.code}: ${second.error.message}`).toBe(true);
  if (second.ok) {
    expect(second.formatted).toBe(first.formatted);
  }
  return first.formatted;
}

describe("Critical JS/TS bug regressions", () => {
  it("formats for, for..in, and for..of loops with let/const without extra semicolons", async () => {
    const src = [
      "async function loops(arr: number[], obj: Record<string, number>, xs: AsyncIterable<number>) {",
      "  for (let i = 0; i < 10; i++) {",
      "    arr.push(i);",
      "  }",
      "  for (const k in obj) {",
      "    arr.push(obj[k]!);",
      "  }",
      "  for (const x of arr) {",
      "    void x;",
      "  }",
      "  for await (const x of xs) {",
      "    void x;",
      "  }",
      "}",
      ""
    ].join("\n");

    const out = await runFormat(src);
    expect(out).toContain("for (let i = 0; i < 10; i++)");
    expect(out).toContain("for (const k in obj)");
    expect(out).toContain("for (const x of arr)");
    expect(out).toContain("for await (const x of xs)");
  });

  it("formats FunctionExpression without duplicating braces across repeated runs", async () => {
    const src = [
      "const fn = function named(a: number) {",
      '  "use strict";',
      "  return a + 1;",
      "};",
      "const empty = function () {};",
      "const gen = async function* () {",
      "  yield 1;",
      "};",
      ""
    ].join("\n");

    const out = await runFormat(src);
    expect(out).not.toContain("{ {");
    expect(out).toContain("const fn = function named(a: number) {\n");
    expect(out).toContain("const empty = function() {};");
    expect(out).toContain("const gen = async function*() {");
  });

  it("prints one-line ternaries once without duplicate comment errors and wraps long ternaries", async () => {
    const withComment = await runFormat(
      "const x = cond ? /* then */ a : b;\n",
      {},
      "javascript",
      "t.js"
    );
    expect(withComment).toBe("const x = cond ? /* then */ a : b;\n");

    const longTernary = await runFormat(
      "const result = veryLongConditionName ? veryLongConsequentExpression : veryLongAlternateExpression;\n",
      { printWidth: 40 },
      "javascript",
      "t.js"
    );
    expect(longTernary).toBe(
      [
        "const result = veryLongConditionName",
        "    ? veryLongConsequentExpression",
        "    : veryLongAlternateExpression;",
        ""
      ].join("\n")
    );
  });

  it("handles WithStatement and unhandled/TS statements without infinite recursion", async () => {
    const withJs = await runFormat("with (obj) {\n  a = 1;\n}\n", {}, "javascript", "w.js");
    expect(withJs).toBe("with (obj) {\n    a = 1;\n}\n");

    const tsImportEquals = await runFormat(
      "// leading\nimport Foo = Bar.Baz;\n",
      {},
      "typescript",
      "imp.ts"
    );
    expect(tsImportEquals).toContain("// leading\nimport Foo = Bar.Baz;");
  });

  it("preserves TypeScript class accessibility, override, abstract, declare, optional, definite, and decorators", async () => {
    const src = [
      "@Controller()",
      "abstract class Service extends Base {",
      "  @Inject()",
      "  private readonly id!: string;",
      "  declare public static readonly version?: number;",
      "  constructor(@Inject() public override readonly dep: Dep) {",
      "    super();",
      "  }",
      "  @Log()",
      "  public override async run<T>(item: T): Promise<T> {",
      "    return item;",
      "  }",
      "  public abstract stop(): void;",
      "}",
      ""
    ].join("\n");

    const out = await runFormat(src);
    expect(out).toContain("@Controller()");
    expect(out).toContain("@Inject()\n    private readonly id!: string;");
    expect(out).toContain("declare public static readonly version?: number;");
    expect(out).toContain("constructor(@Inject() public override readonly dep: Dep)");
    expect(out).toContain("@Log()\n    public override async run<T>(item: T): Promise<T>");
    expect(out).toContain("public abstract stop(): void;");
  });

  it("formats export * as ns, type re-exports, and import/export attributes", async () => {
    const src = [
      'import data from "./a.json" with { type: "json" };',
      'export * as ns from "./x";',
      'export type * as Types from "./types";',
      'export { type Foo, Bar } from "./mod";',
      'export * from "./b.json" with { type: "json" };',
      'export { cfg } from "./c.json" with { type: "json" };',
      ""
    ].join("\n");

    const out = await runFormat(src);
    expect(out).toContain('import data from "./a.json" with { type: "json" };');
    expect(out).toContain('export * as ns from "./x";');
    expect(out).toContain('export type * as Types from "./types";');
    expect(out).toContain('export { type Foo, Bar } from "./mod";');
    expect(out).toContain('export * from "./b.json" with { type: "json" };');
    expect(out).toContain('export { cfg } from "./c.json" with { type: "json" };');
  });

  it("preserves precedence parens and ASI-safe return/throw with line-breaking comments", async () => {
    const js = [
      "const v = (a = 1) + 2;",
      "const f = a || (() => 1);",
      "function ret() {",
      "  return (",
      "    // keep return value",
      "    v + 1",
      "  );",
      "}",
      "function fail() {",
      "  throw (",
      "    // keep thrown error",
      '    new Error("x")',
      "  );",
      "}",
      ""
    ].join("\n");

    const jsOut = await runFormat(js, {}, "javascript", "prec.js");
    expect(jsOut).toContain("const v = (a = 1) + 2;");
    expect(jsOut).toContain("const f = a || (() => 1);");
    expect(jsOut).toContain("return (\n        // keep return value\n        v + 1\n    );");
    expect(jsOut).toContain('throw (\n        // keep thrown error\n        new Error("x")\n    );');

    const ts = [
      "type K = keyof (A | B);",
      "type L = (A | B)[];",
      "type LongUnion = AlphaType | BetaType | GammaType | DeltaType | EpsilonType;",
      "type KeepSemi = string;",
      "type NoSemi = number",
      ""
    ].join("\n");

    const tsOut = await runFormat(ts, { printWidth: 45, semicolons: "preserve" });
    expect(tsOut).toContain("type K = keyof (A | B);");
    expect(tsOut).toContain("type L = (A | B)[];");
    expect(tsOut).toContain("type LongUnion = AlphaType\n    | BetaType");
    expect(tsOut).toContain("type KeepSemi = string;\n");
    expect(tsOut).toContain("type NoSemi = number\n");
  });
});

import * as t from "@babel/types";
import { describe, expect, it } from "vitest";
import {
  BUILT_IN_DEFAULTS,
  formatDocument,
  FormatterRegistry,
  type LanguageId,
  type ResolvedConfig
} from "@the-zone-beautiful/core";
import { jsLanguagePlugin } from "../src/index.js";
import { needsParens } from "../src/printer/parens.js";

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

  it("prints ClassAccessorProperty modifiers in valid JS/TS order before accessor", async () => {
    const src = [
      "@sealed",
      "abstract class BaseAccessor extends SuperBase {",
      "  public static accessor x = 1;",
      "  declare protected accessor y: number;",
      "  public abstract accessor z: string;",
      "  @track",
      "  override accessor w = true;",
      "}",
      ""
    ].join("\n");

    const out = await runFormat(src);
    expect(out).toContain("public static accessor x = 1;");
    expect(out).toContain("declare protected accessor y: number;");
    expect(out).toContain("public abstract accessor z: string;");
    expect(out).toContain("@track\n    override accessor w = true;");
  });

  it("preserves comments on else if branches and empty block bodies", async () => {
    const src = [
      "if (a) {",
      "  x();",
      "} else /* motivo */ if (b) {",
      "  y();",
      "}",
      "",
      "if (a) {",
      "  x();",
      "} // after if",
      "else if (b) {",
      "  y();",
      "} // after else if",
      "",
      "if (a) {",
      "  x();",
      "} else if (b) /* body comment */ {",
      "  y();",
      "}",
      ""
    ].join("\n");

    const out = await runFormat(src, {}, "javascript", "ifelse.js");
    expect(out).toContain("/* motivo */");
    expect(out).toContain("// after if");
    expect(out).toContain("// after else if");
    expect(out).toContain("/* body comment */");
  });

  it("preserves dangling comments in empty exports and string-literal local export names", async () => {
    const src = [
      "export { /* keep */ };",
      "export {",
      "  // keep line",
      "};",
      'export { "foo-bar" as baz } from "./x";',
      'export { "foo-bar" } from "./y";',
      ""
    ].join("\n");

    const out = await runFormat(src, {}, "javascript", "exports.js");
    expect(out).toContain("export { /* keep */ };");
    expect(out).toContain("export {\n    // keep line\n};");
    expect(out).toContain('export { "foo-bar" as baz } from "./x";');
    expect(out).toContain('export { "foo-bar" } from "./y";');
  });

  it("preserves precedence parens for non-null assertions, optional chains, and TS union/array types", async () => {
    const tsSrc = [
      "const a = (x as Foo)!;",
      "const b = (x satisfies Foo)!;",
      "const c = (<Foo>x)!;",
      "const d = (a || b)!;",
      "const e = (a?.b).c;",
      "const f = (a?.b)();",
      "const g = (a?.b).c.d;",
      "const h = (a?.b?.c).d;",
      "const i = new (a?.b)();",
      "const keep = a?.b.c;",
      "const keepCall = a?.b();",
      "type A = (keyof T)[];",
      "type B<T> = T extends (infer U)[] ? U : never;",
      "type C = (() => void) | string;",
      "type D = (new () => void) & string;",
      "type E = (A extends B ? C : D) | string;",
      ""
    ].join("\n");

    const out = await runFormat(tsSrc);
    expect(out).toContain("const a = (x as Foo)!;");
    expect(out).toContain("const b = (x satisfies Foo)!;");
    expect(out).toContain("const c = (<Foo>x)!;");
    expect(out).toContain("const d = (a || b)!;");
    expect(out).toContain("const e = (a?.b).c;");
    expect(out).toContain("const f = (a?.b)();");
    expect(out).toContain("const g = (a?.b).c.d;");
    expect(out).toContain("const h = (a?.b?.c).d;");
    expect(out).toContain("const i = new (a?.b)();");
    expect(out).toContain("const keep = a?.b.c;");
    expect(out).toContain("const keepCall = a?.b();");
    expect(out).toContain("type A = (keyof T)[];");
    expect(out).toContain("type B<T> = T extends (infer U)[] ? U : never;");
    expect(out).toContain("type C = (() => void) | string;");
    expect(out).toContain("type D = (new () => void) & string;");
    expect(out).toContain("type E = (A extends B ? C : D) | string;");

    // Direct AST needsParens assertions (when JSParenthesizedType is absent)
    const keyofNode = t.tsTypeOperator(t.tsTypeReference(t.identifier("T")));
    const inferNode = t.tsInferType(t.tsTypeParameter(null, null, "U"));
    const arrParent = t.tsArrayType(keyofNode);
    expect(needsParens(keyofNode, arrParent, "elementType")).toBe(true);
    expect(needsParens(inferNode, arrParent, "elementType")).toBe(true);

    const fnType = t.tsFunctionType(null, [], t.tsTypeAnnotation(t.tsVoidKeyword()));
    const ctorType = t.tsConstructorType(null, [], t.tsTypeAnnotation(t.tsVoidKeyword()));
    const condType = t.tsConditionalType(
      t.tsTypeReference(t.identifier("A")),
      t.tsTypeReference(t.identifier("B")),
      t.tsTypeReference(t.identifier("C")),
      t.tsTypeReference(t.identifier("D"))
    );
    const unionParent = t.tsUnionType([fnType, t.tsStringKeyword()]);
    const interParent = t.tsIntersectionType([ctorType, t.tsStringKeyword()]);
    expect(needsParens(fnType, unionParent)).toBe(true);
    expect(needsParens(ctorType, interParent)).toBe(true);
    expect(needsParens(condType, unionParent)).toBe(true);
  });

  it("formats ClassMethod, ClassPrivateMethod, and ObjectMethod params via lineBreaks.functionParams and trailingComma", async () => {
    const src = [
      "class Widget {",
      "  update(",
      "    alpha: number,",
      "    beta: string",
      "  ): void {}",
      "  #secret(",
      "    first: boolean,",
      "    second: number",
      "  ) {}",
      "}",
      "const obj = {",
      "  render(",
      "    width: number,",
      "    height: number",
      "  ) {}",
      "};",
      ""
    ].join("\n");

    const preserved = await runFormat(src, { trailingComma: "all" });
    expect(preserved).toContain("    update(\n        alpha: number,\n        beta: string,\n    ): void {}");
    expect(preserved).toContain("    #secret(\n        first: boolean,\n        second: number,\n    ) {}");
    expect(preserved).toContain("    render(\n        width: number,\n        height: number,\n    ) {},");

    const collapsed = await runFormat(src, {
      trailingComma: "all",
      lineBreaks: { ...BUILT_IN_DEFAULTS.lineBreaks, functionParams: "collapse" }
    });
    expect(collapsed).toContain("    update(alpha: number, beta: string): void {}");
    expect(collapsed).toContain("    #secret(first: boolean, second: number) {}");
    expect(collapsed).toContain("    render(width: number, height: number) {},");
  });

  it("prints generic ObjectMethod typeParameters after the key and honors placeOpenBraceOnNewLine", async () => {
    const src = "const o = {\n  map<T>(x: T): T {\n    return x;\n  },\n};\n";
    const standard = await runFormat(src);
    expect(standard).toContain("    map<T>(x: T): T {");

    const allman = await runFormat(src, { placeOpenBraceOnNewLine: true });
    expect(allman).toContain("    map<T>(x: T): T\n    {");
  });

  it("preserves comments on default/namespace imports and formats string-literal import names with quotes config", async () => {
    const src = [
      'import /* def */ Foo from "./a";',
      'import FooAfter /* after-def */ from "./b";',
      'import /* ns */ * as NS from "./c";',
      'import * as /* ns-id */ NS2 from "./d";',
      'import { "foo-bar" as baz } from "./e";',
      ""
    ].join("\n");

    const out = await runFormat(src, { quotes: "single" });
    expect(out).toContain("import /* def */ Foo from './a';");
    expect(out).toContain("import FooAfter /* after-def */ from './b';");
    expect(out).toContain("import /* ns */ * as NS from './c';");
    expect(out).toContain("import * as /* ns-id */ NS2 from './d';");
    expect(out).toContain("import { 'foo-bar' as baz } from './e';");
  });

  it("keeps trailing // comments idempotent on try/catch/finally and do..while", async () => {
    const src = [
      "try {} // nota-try",
      "catch (e) {",
      "  x();",
      "}",
      "",
      "try {",
      "  a();",
      "} // nota1",
      "catch (e) {",
      "  b();",
      "} // nota2",
      "finally {",
      "  c();",
      "}",
      "",
      "do {",
      "  a();",
      "} // nota-do",
      "while (x);",
      ""
    ].join("\n");

    const out = await runFormat(src, {}, "javascript", "try-do.js");
    expect(out).toContain("try {} // nota-try\ncatch (e) {");
    expect(out).toContain("} // nota1\ncatch (e) {");
    expect(out).toContain("} // nota2\nfinally {");
    expect(out).toContain("} // nota-do\nwhile (x);");
  });

  it("preserves dangling comments in empty enum, namespace, and switch containers without extra spaces", async () => {
    const src = [
      "enum Empty {}",
      "enum WithBlock { /* vazio */ }",
      "enum WithLine {",
      "  // vazio",
      "}",
      "namespace EmptyNs {}",
      "namespace NsBlock { /* vazio */ }",
      "namespace NsLine {",
      "  // vazio",
      "}",
      "switch (x) {}",
      "switch (x) { /* vazio */ }",
      "switch (x) {",
      "  // vazio",
      "}",
      ""
    ].join("\n");

    const out = await runFormat(src);
    expect(out).toContain("enum Empty {}");
    expect(out).toContain("enum WithBlock { /* vazio */ }");
    expect(out).toContain("enum WithLine {\n    // vazio\n}");
    expect(out).toContain("namespace EmptyNs {}");
    expect(out).toContain("namespace NsBlock { /* vazio */ }");
    expect(out).toContain("namespace NsLine {\n    // vazio\n}");
    expect(out).toContain("switch (x) {}");
    expect(out).toContain("switch (x) { /* vazio */ }");
    expect(out).toContain("switch (x) {\n    // vazio\n}");
  });
});

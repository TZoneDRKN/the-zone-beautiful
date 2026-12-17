import { describe, expect, it } from "vitest";
import {
  BUILT_IN_DEFAULTS,
  formatDocument,
  FormatterRegistry,
  type FormatContext,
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
  expect(second.ok, second.ok ? undefined : `${second.error.code}: ${second.error.message}`).toBe(
    true
  );
  if (second.ok) {
    expect(second.formatted).toBe(first.formatted);
  }
  return first.formatted;
}

describe("Deep audit JS/JSX/TS/TSX regression suite", () => {
  it("keeps trailing line comments on their items when collapsing arrays and chains", async () => {
    const lineBreaks = {
      ...BUILT_IN_DEFAULTS.lineBreaks,
      arrayLiteral: "collapse" as const,
      methodChains: "collapse" as const
    };
    expect(await runFormat("const a = [\n  1, // first\n  2, // second\n];", { lineBreaks }))
      .toContain("1, // first\n    2, // second\n");
    expect(await runFormat("items\n  .filter(fn) // first\n  .map(g) // second\n  .slice(0);", { lineBreaks }))
      .toContain(".filter(fn) // first\n    .map(g) // second\n    .slice(0)");
    expect(await runFormat("items\n  // lead\n  .filter // trail\n  (fn)\n  .map(g);", { lineBreaks }))
      .toContain("// lead\n    .filter // trail\n    (fn)");
  });

  it("keeps own-line comments from swallowing template and array delimiters", async () => {
    expect(await runFormat("const s = `${x\n// note\n}`;")).toContain("${x\n// note\n}");
    expect(await runFormat("const a = [\n  1\n  // note\n  , 2\n];"))
      .toContain("1,\n    // note\n    2");
  });

  it("prints comments on both shorthand and explicitly aliased specifier names", async () => {
    const source = [
      "import { x /* imported */ as x, /* shorthand */ y } from 'mod';",
      "export { x /* local */ as /* exported */ x, y /* shorthand export */ };"
    ].join("\n");
    const out = await runFormat(source);
    expect(out).toContain("x /* imported */ as x, /* shorthand */ y");
    expect(out).toContain("x /* local */ as /* exported */ x, y /* shorthand export */");
  });

  it("retains a line break after the last JSX attribute and parens around commented arrow parameters", async () => {
    expect(await runFormat(
      'const el = <div\n  a="1" // note\n/>;', { bracketSameLine: true }, "typescriptreact", "test.tsx"
    )).toContain('a="1" // note\n/>');
    expect(await runFormat("const f = (x // note\n) => x;", { arrowParens: "avoid" }))
      .toContain("(\n    x // note\n) => x");
  });

  it("preserves conditional type operands and the NoIn grammar of for initializers", async () => {
    const out = await runFormat([
      "for (x = (a in b); ; ) {}",
      "for (let x = a || (b in c); ; ) {}",
      "for (use(a in b); ; ) {}",
      "for (const x = () => (a in b); ; ) {}",
      "type T = (A extends B ? C : D) extends (E extends F ? G : H) ? I : J;",
      "type U = (() => void) extends (new () => Foo) ? 1 : 0;"
    ].join("\n"));
    expect(out).toContain("for (x = (a in b); ; )");
    expect(out).toContain("for (let x = a || (b in c); ; )");
    expect(out).toContain("for (use(a in b); ; )");
    expect(out).toContain("for (const x = () => (a in b); ; )");
    expect(out).toContain("(A extends B ? C : D) extends (E extends F ? G : H)");
    expect(out).toContain("(() => void) extends (new () => Foo)");
  });

  it("places legacy decorators before default exports and defensive semicolons after leading comments", async () => {
    const decorated = await runFormat("@dec\nexport default class Foo { method(@inject a: string) {} }");
    expect(decorated).toMatch(/^@dec\nexport default class Foo/);
    const members = await runFormat("class Foo {\n  a = 1;\n  // note\n  [sym]() {}\n}", { semicolons: "remove" });
    expect(members).toContain("a = 1\n    // note\n    ;[sym]()");
  });

  it("formats TS overload and abstract method signatures and aligns only broken objects", async () => {
    const signatures = await runFormat(
      "abstract class Foo { public abstract bar(a:number):void; f(a:string):'x'; f(a:string):'x' { return 'x'; } }",
      { semicolons: "remove", quotes: "double" }
    );
    expect(signatures).toContain("public abstract bar(a: number): void\n");
    expect(signatures).toContain('f(a: string): "x"\n');
    const options = { printWidth: 40, alignObjectProperties: "colon" as const };
    expect(await runFormat("const unusuallyLongVariable = { a: 1, longer: 2 };", options))
      .toContain("a     : 1,\n    longer: 2");
    expect(await runFormat("const x = { a: 1, longer: 2 };", options))
      .toContain("{ a: 1, longer: 2 }");
  });

  it("preserves ObjectPattern/ArrayPattern type annotations, optionality, and decorators", async () => {
    const src =
      "function greet({ name }: { name: string }, [x]: number[]) {}\ndeclare function opt({ a }?: { a: number }): void;\n";
    const out = await runFormat(src);
    expect(out).toContain("function greet({ name }: { name: string; }, [x]: number[]) {}");
    expect(out).toContain("declare function opt({ a }?: { a: number; }): void;");
  });

  it("preserves sparse array holes and destructuring holes without shifting indices", async () => {
    const src = "const [a, , c] = arr;\nconst b = [1, , , 4];\nconst d = [, ,];\n";
    const out = await runFormat(src, {}, "javascript", "sparse.js");
    expect(out).toBe("const [a, , c] = arr;\nconst b = [1, , , 4];\nconst d = [, ,];\n");
  });

  it("keeps suppressed EmptyStatement comments separated from following statements", async () => {
    const out = await runFormat("// hello\n;\nconst a = 1;\n", {}, "javascript", "empty.js");
    expect(out).toBe("// hello\nconst a = 1;\n");
  });

  it("preserves TypeScript 5.x const type params, abstract constructors, declare function*, interface get/set, and TSX <T,>", async () => {
    const tsOut = await runFormat(
      [
        "function f<const T>(x: T): T { return x; }",
        "type C = abstract new () => Foo;",
        "declare function* gen(): Generator<number>;",
        "interface Foo { get bar(): number; set bar(v: number); }",
        "namespace A.B.C { export type X = number; }",
        'declare module "foo";',
        'declare module "bar";',
        ""
      ].join("\n")
    );
    expect(tsOut).toContain("function f<const T>(x: T): T");
    expect(tsOut).toContain("type C = abstract new () => Foo;");
    expect(tsOut).toContain("declare function* gen(): Generator<number>;");
    expect(tsOut).toContain("get bar(): number;");
    expect(tsOut).toContain("set bar(v: number);");
    expect(tsOut).toContain("namespace A.B.C {");
    expect(tsOut).toContain('declare module "foo";\ndeclare module "bar";');

    const tsxOut = await runFormat(
      "const id = <T,>(x: T) => x;\n",
      {},
      "typescriptreact",
      "arrow.tsx"
    );
    expect(tsxOut).toBe("const id = <T,>(x: T) => x;\n");
  });

  it("preserves all precedence and grammar parentheses across JS/TS expressions", async () => {
    const jsOut = await runFormat(
      [
        "const x = -(-a);",
        "const y = +(+a);",
        "const z = -(--a);",
        "const n = new (a().b)();",
        "const t = (a + b)`foo`;",
        "const o = (a?.b)`foo`;",
        "function f(p = (a, b)) {}",
        "function* g() { return (yield a).b + (yield a)(); }",
        "const s = 1 << (1 << 2);",
        "const eq = a === (b === c);",
        "class A extends (B || C) {}",
        "const fn = () => ({ a: 1 }) + x;",
        "({ a } = obj);",
        "({ a: 1 }) + 1;",
        "for (let x = (a in b); ; ) {}",
        "for ((async) of xs) {}",
        ""
      ].join("\n"),
      {},
      "javascript",
      "parens.js"
    );
    expect(jsOut).toContain("-(-a)");
    expect(jsOut).toContain("+(+a)");
    expect(jsOut).toContain("-(--a)");
    expect(jsOut).toContain("new (a().b)()");
    expect(jsOut).toContain("(a + b)`foo`");
    expect(jsOut).toContain("(a?.b)`foo`");
    expect(jsOut).toContain("function f(p = (a, b)) {}");
    expect(jsOut).toContain("(yield a).b + (yield a)()");
    expect(jsOut).toContain("1 << (1 << 2)");
    expect(jsOut).toContain("a === (b === c)");
    expect(jsOut).toContain("class A extends (B || C) {}");
    expect(jsOut).toContain("const fn = () => ({ a: 1 } + x);");
    expect(jsOut).toContain("({ a } = obj);");
    expect(jsOut).toContain("({ a: 1 } + 1);");
    expect(jsOut).toContain("for (let x = (a in b); ; ) {}");
    expect(jsOut).toContain("for ((async) of xs) {}");

    const tsOut = await runFormat(
      [
        "const f = (() => 1) as any;",
        "const c = (a ? b : c) satisfies number;",
        "const g = <number>(a + b);",
        "const h = (<number>a) ** 2;",
        "const m = (a?.b)!.c;",
        "const inst = (foo<number>).bar;",
        ""
      ].join("\n")
    );
    expect(tsOut).toContain("(() => 1) as any");
    expect(tsOut).toContain("(a ? b : c) satisfies number");
    expect(tsOut).toContain("<number>(a + b)");
    expect(tsOut).toContain("(<number>a) ** 2");
    expect(tsOut).toContain("(a?.b!).c");
    expect(tsOut).toContain("(foo<number>).bar");
  });

  it("preserves JSX HTML entities, JSX comments, and directive/ASI safety with semicolons: remove", async () => {
    const jsxOut = await runFormat(
      [
        "const el = (",
        "  <div>",
        "    &lt;hello&gt; &amp; &nbsp;",
        "    {",
        "      x // keep",
        "    }",
        "    {",
        "      // empty expr",
        "    }",
        "  </div>",
        ");",
        ""
      ].join("\n"),
      {},
      "javascriptreact",
      "entities.jsx"
    );
    expect(jsxOut).toContain("&lt;hello&gt; &amp; &nbsp;");
    expect(jsxOut).toContain("x // keep");
    expect(jsxOut).toContain("// empty expr");

    const noSemiOut = await runFormat(
      [
        '"use strict";',
        "(function () {})();",
        "if (a) foo(); else bar();",
        "[1, 2].forEach(x);",
        "const jsx = b;",
        "<div />;",
        "class Foo {",
        "  a = 1;",
        "  [Symbol.iterator]() {}",
        "}",
        ""
      ].join("\n"),
      { semicolons: "remove" },
      "javascriptreact",
      "asi.jsx"
    );
    expect(noSemiOut).toContain(';(function() {})()');
    expect(noSemiOut).toContain(";[1, 2].forEach(x)");
    expect(noSemiOut).toContain(";<div />");
    expect(noSemiOut).toContain(";[Symbol.iterator]() {}");
  });

  it("handles tzone-ignore-start/end scoping, empty containers with //, multiple trailing //, method chains, and template comments", async () => {
    const ignored = await runFormat(
      [
        "function a() {",
        "  // tzone-ignore-start",
        "  const x=1;",
        "  // tzone-ignore-end",
        "}",
        "function b() {",
        "  const   y=2;",
        "}",
        "function c() {",
        "  // tzone-ignore-start",
        "  const z=3;",
        "  // tzone-ignore-end",
        "}",
        ""
      ].join("\n"),
      {},
      "javascript",
      "ig.js"
    );
    expect(ignored).toContain("const x=1;");
    expect(ignored).toContain("const y = 2;");
    expect(ignored).toContain("const z=3;");

    const commentsOut = await runFormat(
      [
        "const a = [",
        "  // empty arr",
        "];",
        "const o = {",
        "  // empty obj",
        "};",
        "const s = `hello ${/* c */ x}`;",
        "const chain = items",
        "  // filter positive",
        "  .filter((n) => n > 0) // keep",
        "  .map((n) => n * 2);",
        "const end = 1;",
        "// line 1",
        "// line 2",
        ""
      ].join("\n"),
      {},
      "typescript",
      "comments.ts"
    );
    expect(commentsOut).toContain("// empty arr");
    expect(commentsOut).toContain("// empty obj");
    expect(commentsOut).toContain("/* c */");
    expect(commentsOut).toContain("// filter positive\n    .filter");
    expect(commentsOut).toContain(".filter((n) => n > 0) // keep\n    .map");
    expect(commentsOut).toContain("// line 1\n// line 2");
  });

  it("supports .cjs top-level return, empty import braces, @dec export class, ClassBody blanks/StaticBlock, and quote/arrow/align fixes", async () => {
    const cjsOut = await runFormat(
      "if (!x) return;\nmodule.exports = 1;\n",
      {},
      "javascript",
      "mod.cjs"
    );
    expect(cjsOut).toContain("return;");

    const tsOut = await runFormat(
      [
        'import type {} from "./a";',
        'import data from "./a.json" with { type: \'json\' };',
        'const s = "hello";',
        "@dec",
        "export class Foo {",
        "  static { const x=1; }",
        "",
        "  bar() {}",
        "}",
        "const fn = (a, b) =>",
        "  a + b;",
        "const obj = { a: 123456789012345, longerKey: 123456789012345 };",
        ""
      ].join("\n"),
      { quotes: "auto", printWidth: 40, alignObjectProperties: "colon" },
      "typescript",
      "misc.ts"
    );
    expect(tsOut).toContain('import type {} from "./a";');
    expect(tsOut).toContain("@dec\nexport class Foo");
    expect(tsOut).toContain("    static {\n        const x = 1;\n    }");
    expect(tsOut).toContain("const fn = (a, b) => a + b;");
    expect(tsOut).toContain("a        : 123456789012345,");
  });

  it("snaps range formatting away from non-standalone nodes (class members, return, for-init)", () => {
    const source = [
      "class Widget {",
      "    private x = 1;",
      "    bar(a: number) {",
      "        const inner = 2;",
      "        return inner + a;",
      "    }",
      "}",
      ""
    ].join("\n");
    const ctx: FormatContext = {
      source,
      filePath: "widget.ts",
      languageId: "typescript",
      config: BUILT_IN_DEFAULTS,
      warnings: [],
      async formatEmbedded() {
        return { ok: true, formatted: "", changed: false, languageId: "typescript" };
      }
    };
    const parsed = jsLanguagePlugin.parse(source, ctx);

    // Inside `const inner = 2;` -> snaps to `const inner = 2;`
    const innerOff = source.indexOf("inner = 2");
    const innerMatch = jsLanguagePlugin.findEnclosingRange!(parsed, innerOff, innerOff + 5, ctx);
    expect(innerMatch).not.toBeNull();
    expect(source.slice(innerMatch!.startOffset, innerMatch!.endOffset)).toBe("const inner = 2;");

    // Selecting `return inner + a;` -> snaps to enclosing `ClassDeclaration` (standalone)
    const retOff = source.indexOf("return inner");
    const retMatch = jsLanguagePlugin.findEnclosingRange!(parsed, retOff, retOff + 6, ctx);
    expect(retMatch).not.toBeNull();
    expect(source.slice(retMatch!.startOffset, retMatch!.endOffset).startsWith("class Widget")).toBe(
      true
    );
  });

  it("formats TS CommonJS import-equals, export assignment, and namespace export declarations", async () => {
    const src = [
      'import fs = require("node:fs");',
      'export import a = require("./a");',
      'import type b = require("./b");',
      "import C = Foo.Bar;",
      "export = {fs};",
      "export as namespace MyLib;",
      ""
    ].join("\n");

    const singleOut = await runFormat(src, { quotes: "single" }, "typescript", "mod.cts");
    expect(singleOut).toContain("import fs = require('node:fs');");
    expect(singleOut).toContain("export import a = require('./a');");
    expect(singleOut).toContain("import type b = require('./b');");
    expect(singleOut).toContain("import C = Foo.Bar;");
    expect(singleOut).toContain("export = { fs };");
    expect(singleOut).toContain("export as namespace MyLib;");

    const autoOut = await runFormat(
      'import fs = require("node:fs");\nconst s = \'str\';\nexport = {fs};\n',
      { quotes: "auto" },
      "typescript",
      "mod.cts"
    );
    expect(autoOut).toContain('import fs = require("node:fs");');
    expect(autoOut).toContain("const s = 'str';");
    expect(autoOut).toContain("export = { fs };");
  });
});

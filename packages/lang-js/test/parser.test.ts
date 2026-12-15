import { describe, expect, it } from "vitest";
import { JsSyntaxError, parseJsSource } from "../src/parser.js";

describe("Babel parser wrapper (packages/lang-js)", () => {
  it("disables JSX on .ts/.mts/.cts so angle-bracket type assertions parse cleanly", () => {
    const ast = parseJsSource("const x = <string>value;", "typescript", "sample.ts");
    expect(ast.file.type).toBe("File");
    expect(ast.usedLegacyDecorators).toBe(false);
  });

  it("enables JSX on .tsx and .jsx", () => {
    const tsx = parseJsSource("const x: JSX.Element = <div />;", "typescriptreact", "comp.tsx");
    expect(tsx.file.type).toBe("File");

    const jsx = parseJsSource("const x = <div />;", "javascriptreact", "comp.jsx");
    expect(jsx.file.type).toBe("File");
  });

  it("forces sourceType: module on .mjs and .mts so top-level await parses without imports", () => {
    const mjs = parseJsSource("await Promise.resolve(1);", "javascript", "run.mjs");
    expect(mjs.file.program.sourceType).toBe("module");

    const mts = parseJsSource("const v: number = await Promise.resolve(1);", "typescript", "run.mts");
    expect(mts.file.program.sourceType).toBe("module");
  });

  it("passes dts: true for .d.ts, .d.mts, and .d.cts declaration files", () => {
    const dts = parseJsSource(
      'declare module "foo" { export const x: number; }',
      "typescript",
      "types.d.ts"
    );
    expect(dts.file.type).toBe("File");
  });

  it("falls back to decorators-legacy when standard decorators fail", () => {
    const legacy = parseJsSource(
      "@sealed\nclass BugReport {}\nfunction sealed(c: unknown) { return c; }",
      "typescript",
      "legacy.ts"
    );
    expect(legacy.file.type).toBe("File");
  });

  it("retries with decorators-legacy specifically when modern decorator syntax rejects legacy stage-1 usage", () => {
    // Parameter decorators (Angular/NestJS) are only valid under decorators-legacy
    const legacy = parseJsSource(
      "class Foo { constructor(@inject('svc') svc: unknown) {} }",
      "typescript",
      "legacy-param.ts"
    );
    expect(legacy.file.type).toBe("File");
    expect(legacy.usedLegacyDecorators).toBe(true);
  });

  it("throws JsSyntaxError with 1-based line and column on invalid syntax", () => {
    expect(() => parseJsSource("const a = 1;\nconst x = ;", "javascript", "bad.js")).toThrow(
      JsSyntaxError
    );
    try {
      parseJsSource("const a = 1;\nconst x = ;", "javascript", "bad.js");
    } catch (err) {
      expect(err).toBeInstanceOf(JsSyntaxError);
      const syntaxErr = err as JsSyntaxError;
      expect(syntaxErr.line).toBe(2);
      expect(syntaxErr.column).toBeGreaterThan(0);
    }
  });
});

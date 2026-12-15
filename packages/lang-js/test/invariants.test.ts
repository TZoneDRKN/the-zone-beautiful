import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  BUILT_IN_DEFAULTS,
  formatDocument,
  FormatterRegistry,
  type LanguageId,
  type LineBreakMode,
  type ResolvedConfig
} from "@the-zone-beautiful/core";
import { jsLanguagePlugin } from "../src/index.js";

const FIXTURES_DIR = resolve(import.meta.dirname, "../../../fixtures");

function withAllLineBreakModes(mode: LineBreakMode): ResolvedConfig {
  return {
    ...BUILT_IN_DEFAULTS,
    lineBreaks: {
      jsxElement: mode,
      jsxAttributes: mode,
      objectLiteral: mode,
      arrayLiteral: mode,
      functionParams: mode,
      callArgs: mode,
      methodChains: mode,
      imports: mode,
      ternary: mode,
      htmlElements: mode,
      htmlAttributes: mode,
      cssRules: mode
    }
  };
}

const VALID_FIXTURES: Array<{
  lang: LanguageId;
  inputPath: string;
  expectedPath: string;
}> = [
  { lang: "javascript", inputPath: "js/input.js", expectedPath: "js/expected.js" },
  { lang: "javascriptreact", inputPath: "jsx/input.jsx", expectedPath: "jsx/expected.jsx" },
  { lang: "typescript", inputPath: "ts/input.ts", expectedPath: "ts/expected.ts" },
  { lang: "typescriptreact", inputPath: "tsx/input.tsx", expectedPath: "tsx/expected.tsx" }
];

const BROKEN_FIXTURES: Array<{ lang: LanguageId; path: string }> = [
  { lang: "javascript", path: "js/broken.js" },
  { lang: "javascriptreact", path: "jsx/broken.jsx" },
  { lang: "typescript", path: "ts/broken.ts" },
  { lang: "typescriptreact", path: "tsx/broken.tsx" }
];

describe("jsLanguagePlugin integration & invariant suite", () => {
  const registry = new FormatterRegistry();
  registry.register(jsLanguagePlugin);

  it("matches golden outputs across JS, JSX, TS, and TSX", async () => {
    for (const fx of VALID_FIXTURES) {
      const input = readFileSync(resolve(FIXTURES_DIR, fx.inputPath), "utf8").replace(/\r\n/g, "\n");
      const expected = readFileSync(resolve(FIXTURES_DIR, fx.expectedPath), "utf8").replace(
        /\r\n/g,
        "\n"
      );

      const res = await formatDocument(registry, {
        source: input,
        filePath: fx.inputPath,
        languageId: fx.lang,
        config: BUILT_IN_DEFAULTS
      });
      expect(res, fx.inputPath).toMatchObject({ ok: true });
      if (res.ok) {
        expect(res.formatted).toBe(expected);
      }
    }
  });

  it("guarantees strict idempotency across preserve, collapse, and expand modes", async () => {
    for (const fx of VALID_FIXTURES) {
      const input = readFileSync(resolve(FIXTURES_DIR, fx.inputPath), "utf8").replace(/\r\n/g, "\n");
      for (const mode of ["preserve", "collapse", "expand"] as const) {
        const cfg = withAllLineBreakModes(mode);
        const once = await formatDocument(registry, {
          source: input,
          filePath: fx.inputPath,
          languageId: fx.lang,
          config: cfg
        });
        expect(once.ok).toBe(true);
        if (once.ok) {
          const twice = await formatDocument(registry, {
            source: once.formatted,
            filePath: fx.inputPath,
            languageId: fx.lang,
            config: cfg
          });
          expect(twice.ok).toBe(true);
          if (twice.ok) {
            expect(twice.formatted).toBe(once.formatted);
          }
        }
      }
    }
  });

  it("preserves CRLF line endings under endOfLine: auto", async () => {
    for (const fx of VALID_FIXTURES) {
      const inputLf = readFileSync(resolve(FIXTURES_DIR, fx.inputPath), "utf8").replace(/\r\n/g, "\n");
      const inputCrlf = inputLf.replace(/\n/g, "\r\n");
      const res = await formatDocument(registry, {
        source: inputCrlf,
        filePath: fx.inputPath,
        languageId: fx.lang,
        config: BUILT_IN_DEFAULTS
      });
      expect(res, fx.inputPath).toMatchObject({ ok: true });
      if (res.ok) {
        expect(res.formatted.includes("\r\n")).toBe(true);
        expect(res.formatted.replace(/\r\n/g, "")).not.toContain("\n");
      }
    }
  });

  it("fails closed with PARSE_ERROR on broken syntax inputs", async () => {
    for (const fx of BROKEN_FIXTURES) {
      const broken = readFileSync(resolve(FIXTURES_DIR, fx.path), "utf8");
      const res = await formatDocument(registry, {
        source: broken,
        filePath: fx.path,
        languageId: fx.lang,
        config: BUILT_IN_DEFAULTS
      });
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.error.code).toBe("PARSE_ERROR");
        expect(res.formatted).toBe(broken);
        expect(res.changed).toBe(false);
      }
    }
  });

  it("snaps partial selections via findEnclosingRange and flags expression-only objects", () => {
    const src = "function demo() {\n    const obj = { a: 1, b: 2 };\n    return obj;\n}\n";
    const dummyCtx = {
      source: src,
      languageId: "javascript" as const,
      config: BUILT_IN_DEFAULTS,
      warnings: [],
      async formatEmbedded() {
        throw new Error("not used");
      }
    };
    const parsed = jsLanguagePlugin.parse(src, dummyCtx);

    // Selecting inside `{ a: 1, b: 2 }` snaps to ObjectExpression (isExpressionOnly) or VariableDeclaration
    const objStart = src.indexOf("{ a:");
    const matchObj = jsLanguagePlugin.findEnclosingRange!(parsed, objStart + 2, objStart + 6, dummyCtx);
    expect(matchObj).not.toBeNull();
    expect(matchObj!.baseIndentLevel).toBe(1);
    expect(matchObj!.isExpressionOnly).toBe(true);
    expect(src.slice(matchObj!.startOffset, matchObj!.endOffset)).toBe("{ a: 1, b: 2 }");

    // Selecting across statement snaps to VariableDeclaration
    const varStart = src.indexOf("const obj");
    const matchStmt = jsLanguagePlugin.findEnclosingRange!(parsed, varStart + 2, varStart + 20, dummyCtx);
    expect(matchStmt).not.toBeNull();
    expect(src.slice(matchStmt!.startOffset, matchStmt!.endOffset)).toBe("const obj = { a: 1, b: 2 };");
  });
});

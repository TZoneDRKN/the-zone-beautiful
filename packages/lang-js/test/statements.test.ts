import { describe, expect, it } from "vitest";
import { BUILT_IN_DEFAULTS, detectEndOfLine, printDocToString, type ResolvedConfig } from "@the-zone-beautiful/core";
import { attachCommentsSingleOwner } from "../src/comments.js";
import { parseJsSource } from "../src/parser.js";
import { printAstToDoc } from "../src/printer/index.js";

function formatJs(
  source: string,
  overrides: Partial<ResolvedConfig> = {},
  languageId: "javascript" | "typescript" | "javascriptreact" | "typescriptreact" = "javascript",
  filePath?: string
): string {
  const config: ResolvedConfig = { ...BUILT_IN_DEFAULTS, ...overrides };
  const parsed = parseJsSource(source, languageId, filePath);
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

describe("Core JS/TS statements, expressions, parens & ASI printer", () => {
  it("preserves hashbang at line 0 and StringLiteral / TemplateLiteral fidelity", () => {
    const src = `#!/usr/bin/env node\n'use strict';\nconst hex = "\\x41";\nconst tpl = \`a\n\n\nb\`;\n`;
    const out = formatJs(src, { quotes: "double" });
    expect(out.startsWith("#!/usr/bin/env node\n")).toBe(true);
    expect(out).toContain("'use strict';");
    expect(out).toContain('"\\x41"');
    expect(out).toContain("`a\n\n\nb`");
  });

  it("strips redundant parens while strictly preserving precedence", () => {
    expect(formatJs("const x = (1 + 2);\n")).toBe("const x = 1 + 2;\n");
    expect(formatJs("const y = (a + b) * c;\n")).toBe("const y = (a + b) * c;\n");
    expect(formatJs("const z = (a ?? b) || c;\n")).toBe("const z = (a ?? b) || c;\n");
    expect(formatJs("const f = () => ({ a: 1 });\n")).toBe("const f = () => ({ a: 1 });\n");
    expect(formatJs("const fn = (() => 1)();\n")).toBe("const fn = (() => 1)();\n");
  });

  it("respects arrowParens across always, avoid, and preserve", () => {
    expect(formatJs("const f = (x) => x;\n", { arrowParens: "avoid" })).toBe("const f = x => x;\n");
    expect(formatJs("const f = x => x;\n", { arrowParens: "always" })).toBe("const f = (x) => x;\n");
    expect(formatJs("const f = (x) => x;\nconst g = y => y;\n", { arrowParens: "preserve" })).toBe(
      "const f = (x) => x;\nconst g = y => y;\n"
    );
  });

  it("handles ASI-safe semicolons across insert, remove, and preserve without EmptyStatement duplication", () => {
    const iife = "const a = 1;\n(() => 1)();\n";
    expect(formatJs(iife, { semicolons: "remove" })).toBe("const a = 1\n;(() => 1)()\n");
    expect(formatJs(formatJs(iife, { semicolons: "remove" }), { semicolons: "remove" })).toBe(
      "const a = 1\n;(() => 1)()\n"
    );

    const tsAngle = "const a = 1;\n<string>val;\n";
    expect(formatJs(tsAngle, { semicolons: "remove" }, "typescript", "a.ts")).toBe(
      "const a = 1\n;<string>val\n"
    );

    expect(formatJs("const a = 1;\nconst b = 2\n", { semicolons: "preserve" })).toBe(
      "const a = 1;\nconst b = 2\n"
    );
    expect(formatJs("while (cond);\n", { semicolons: "remove" })).toBe("while (cond);\n");
  });

  it("supports placeOpenBraceOnNewLine (Allman) for if/else/try/catch/finally", () => {
    const code = "if (ok) { a(); } else { b(); }\ntry { c(); } catch (e) { d(); } finally { e(); }\n";
    expect(formatJs(code, { placeOpenBraceOnNewLine: true })).toBe(
      [
        "if (ok)",
        "{",
        "    a();",
        "}",
        "else",
        "{",
        "    b();",
        "}",
        "try",
        "{",
        "    c();",
        "}",
        "catch (e)",
        "{",
        "    d();",
        "}",
        "finally",
        "{",
        "    e();",
        "}",
        ""
      ].join("\n")
    );
  });

  it("preserves maxBlankLines and preserveEdgeBlankLines strictly inside blocks", () => {
    const code = "\n\nfunction f() {\n\n  const a = 1;\n\n\n  const b = 2;\n\n}\n\n";
    expect(formatJs(code, { maxBlankLines: 1, preserveEdgeBlankLines: true })).toBe(
      "function f() {\n\n    const a = 1;\n\n    const b = 2;\n\n}\n"
    );
    expect(formatJs(code, { maxBlankLines: 1, preserveEdgeBlankLines: false })).toBe(
      "function f() {\n    const a = 1;\n\n    const b = 2;\n}\n"
    );
  });

  it("formats TypeScript interfaces, type aliases, enums, assertions, and bracketSpacing", () => {
    const tsCode = [
      "interface User<T> { id: T; name: string; }",
      "type Status = 'ok' | 'err';",
      "enum Role { Admin = 1, Guest = 2 }",
      "const res = (val as string) satisfies string;"
    ].join("\n");

    const outRemove = formatJs(
      tsCode,
      { semicolons: "remove", bracketSpacing: false, quotes: "double" },
      "typescript",
      "types.ts"
    );
    expect(outRemove).toContain("interface User<T> {id: T; name: string}");
    expect(outRemove).toContain('type Status = "ok" | "err"');
    expect(outRemove).toContain("enum Role");
    expect(outRemove).toContain("val as string satisfies string");
  });
});

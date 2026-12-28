import { describe, expect, it } from "vitest";
import {
  BUILT_IN_DEFAULTS,
  formatDocument,
  FormatterRegistry,
  type ResolvedConfig
} from "@the-zone-beautiful/core";
import { jsonLanguagePlugins } from "../src/index.js";

function createRegistry(): FormatterRegistry {
  const registry = new FormatterRegistry();
  for (const plugin of jsonLanguagePlugins) {
    registry.register(plugin);
  }
  return registry;
}

async function runFormat(
  source: string,
  languageId: "json" | "jsonc",
  overrides: Partial<ResolvedConfig> = {}
) {
  const registry = createRegistry();
  const config: ResolvedConfig = {
    ...BUILT_IN_DEFAULTS,
    ...overrides,
    lineBreaks: {
      ...BUILT_IN_DEFAULTS.lineBreaks,
      ...(overrides.lineBreaks ?? {})
    }
  };
  return formatDocument(registry, {
    source,
    filePath: languageId === "json" ? "data.json" : "data.jsonc",
    languageId,
    config
  });
}

describe("@the-zone-beautiful/lang-json", () => {
  it("formats strict JSON while preserving single-line vs multi-line intent and raw tokens", async () => {
    const single = '{"a":1.0,"b":1e5,"c":"\\u0041"}';
    const singleRes = await runFormat(single, "json");
    expect(singleRes.ok).toBe(true);
    if (!singleRes.ok) return;
    expect(singleRes.formatted).toBe('{ "a": 1.0, "b": 1e5, "c": "\\u0041" }\n');

    const tightRes = await runFormat(single, "json", { bracketSpacing: false });
    expect(tightRes.ok).toBe(true);
    if (tightRes.ok) {
      expect(tightRes.formatted).toBe('{"a": 1.0, "b": 1e5, "c": "\\u0041"}\n');
    }

    const multi = '{\n"name":"app",\n\n\n"items":[1,2,3]\n}\n';
    const multiRes = await runFormat(multi, "json", { tabWidth: 2, trailingComma: "all" });
    expect(multiRes.ok).toBe(true);
    if (!multiRes.ok) return;
    expect(multiRes.formatted).toBe('{\n  "name": "app",\n\n  "items": [1, 2, 3]\n}\n');

    // Strict idempotency
    const twice = await runFormat(multiRes.formatted, "json", { tabWidth: 2, trailingComma: "all" });
    expect(twice.ok).toBe(true);
    if (twice.ok) {
      expect(twice.formatted).toBe(multiRes.formatted);
    }
  });

  it("fails closed on comments, trailing commas, and malformed syntax in strict JSON", async () => {
    for (const bad of [
      '{"a": 1, // comment\n}',
      '{"a": 1 /* block */}',
      '{"a": 1,}',
      "[1, 2,]",
      '{"a": }',
      '{"a": 1} {"b": 2}',
      '{"a": "unterminated}',
      ""
    ]) {
      const res = await runFormat(bad, "json");
      expect(res.ok).toBe(false);
    }
  });

  it("preserves all comments and trailing comma policies in JSONC with strict idempotency", async () => {
    const source = [
      "// top comment",
      "{",
      '  "compilerOptions": {',
      "    // strict mode",
      '    "strict": true, // inline note',
      '    "target": /* inline */ "ES2022",',
      '    "lib": [',
      '      "ES2022", // first',
      "      /* second */",
      '      "DOM"',
      "    ],",
      "    // trailing inner",
      "  }",
      "}",
      "// eof comment"
    ].join("\n");

    const res = await runFormat(source, "jsonc", { tabWidth: 2, trailingComma: "es5" });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.formatted).toContain("// top comment");
    expect(res.formatted).toContain("// strict mode");
    expect(res.formatted).toContain("// inline note");
    expect(res.formatted).toContain("/* inline */");
    expect(res.formatted).toContain("// first");
    expect(res.formatted).toContain("/* second */");
    expect(res.formatted).toContain("// trailing inner");
    expect(res.formatted).toContain("// eof comment");
    expect(res.formatted).toContain('"DOM",');

    const second = await runFormat(res.formatted, "jsonc", { tabWidth: 2, trailingComma: "es5" });
    expect(second.ok).toBe(true);
    if (second.ok) {
      expect(second.formatted).toBe(res.formatted);
    }

    const noTrailing = await runFormat(source, "jsonc", { tabWidth: 2, trailingComma: "none" });
    expect(noTrailing.ok).toBe(true);
    if (noTrailing.ok) {
      expect(noTrailing.formatted).not.toContain('"DOM",');
    }
  });

  it("handles empty containers containing comments and honors lineBreaks modes", async () => {
    const emptyLineComment = "{\n// keep me\n}\n";
    const r1 = await runFormat(emptyLineComment, "jsonc", { tabWidth: 2 });
    expect(r1.ok).toBe(true);
    if (r1.ok) {
      expect(r1.formatted).toBe("{\n  // keep me\n}\n");
    }

    const emptyBlockInline = "{/* keep */}";
    const r2 = await runFormat(emptyBlockInline, "jsonc");
    expect(r2.ok).toBe(true);
    if (r2.ok) {
      expect(r2.formatted).toBe("{ /* keep */ }\n");
    }

    const expanded = await runFormat("[1, 2, 3]", "json", {
      tabWidth: 2,
      lineBreaks: { ...BUILT_IN_DEFAULTS.lineBreaks, arrayLiteral: "expand" }
    });
    expect(expanded.ok).toBe(true);
    if (expanded.ok) {
      expect(expanded.formatted).toBe("[\n  1,\n  2,\n  3\n]\n");
    }

    const collapsed = await runFormat("[\n  1,\n  2,\n  3\n]", "json", {
      tabWidth: 2,
      lineBreaks: { ...BUILT_IN_DEFAULTS.lineBreaks, arrayLiteral: "collapse" }
    });
    expect(collapsed.ok).toBe(true);
    if (collapsed.ok) {
      expect(collapsed.formatted).toBe("[1, 2, 3]\n");
    }
  });

  it("infers jsonc for tsconfig/jsconfig/.vscode/*.json/.tzonebeautiful.json and json otherwise", () => {
    const registry = createRegistry();
    expect(registry.inferLanguageId("/repo/package.json")).toBe("json");
    expect(registry.inferLanguageId("/repo/data.json")).toBe("json");
    expect(registry.inferLanguageId("/repo/data.jsonc")).toBe("jsonc");
    expect(registry.inferLanguageId("/repo/tsconfig.json")).toBe("jsonc");
    expect(registry.inferLanguageId("/repo/tsconfig.build.json")).toBe("jsonc");
    expect(registry.inferLanguageId("/repo/.vscode/settings.json")).toBe("jsonc");
    expect(registry.inferLanguageId("/repo/.tzonebeautiful.json")).toBe("jsonc");
  });

  it("never adds a trailing comma to a .json file read as JSONC, but keeps the ones it has", async () => {
    const registry = createRegistry();
    for (const [source, expected] of [
      ['{\n// c\n"a": [\n1\n]\n}\n', '{\n    // c\n    "a": [\n        1\n    ]\n}\n'],
      ['{\n"a": 1,\n}\n', '{\n    "a": 1,\n}\n']
    ]) {
      const res = await formatDocument(registry, {
        source: source!,
        filePath: "/repo/.eslintrc.json",
        config: BUILT_IN_DEFAULTS
      });
      expect(res.ok && res.formatted).toBe(expected);
    }
  });

  it.each([
    ['{\n"a": 1 // c1\n, // c2\n"b": 2\n}\n', '{\n    "a": 1, // c1\n    // c2\n    "b": 2,\n}\n'],
    ['{\n"a": 1 // c1\n/* c2 */,\n"b": 2\n}\n', '{\n    "a": 1, // c1\n    /* c2 */\n    "b": 2,\n}\n'],
    ['[\n1 // c1\n, // c2\n2\n]\n', '[\n    1, // c1\n    // c2\n    2,\n]\n'],
    ['{\n"a": // c\n// d\n1\n}\n', '{\n    "a": // c\n    // d\n    1,\n}\n']
  ])("keeps every line comment on its own line: %j", async (source, expected) => {
    const res = await runFormat(source, "jsonc");
    expect(res.ok && res.formatted).toBe(expected);
    const again = await runFormat(expected, "jsonc");
    expect(again.ok && again.formatted).toBe(expected);
  });

  it.each(["\n", "\r\n"])("keeps the inside of a multi-line block comment as written (%j)", async (eol) => {
    const source = ["{", "  /*", "   * a", "", "", "", "   * b   ", "   */", '  "a": 1', "}", ""].join(eol);
    const expected = ["{", "    /*", "   * a", "", "", "", "   * b   ", "   */", '    "a": 1,', "}", ""].join(eol);
    const res = await runFormat(source, "jsonc");
    expect(res.ok && res.formatted).toBe(expected);
  });

  it("breaks every container around a multi-line block comment, even in collapse mode", async () => {
    const lineBreaks = { ...BUILT_IN_DEFAULTS.lineBreaks, objectLiteral: "collapse" as const };
    const first = await runFormat('{"o": {"x": /* a\n\n\nb */ 1}}\n', "jsonc", { lineBreaks });
    expect(first.ok && first.formatted).toBe('{\n    "o": {\n        "x": /* a\n\n\nb */ 1,\n    },\n}\n');
    if (!first.ok) return;
    const second = await runFormat(first.formatted, "jsonc", { lineBreaks });
    expect(second.ok && second.formatted).toBe(first.formatted);
  });

  it("accepts a leading UTF-8 byte order mark", async () => {
    const result = await runFormat("\ufeff{\"a\":1}", "json");
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.formatted).toBe('{ "a": 1 }\n');
    }
  });
});

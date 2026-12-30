import { describe, expect, it, vi } from "vitest";
import { BUILT_IN_DEFAULTS } from "../src/config/defaults.js";
import { ConfigValidationError } from "../src/config/validator.js";
import { concat, hardline } from "../src/doc/builders.js";
import { formatDocument } from "../src/plugin/formatter.js";
import { FormatterRegistry } from "../src/plugin/registry.js";
import type { LanguagePlugin } from "../src/plugin/types.js";

function createMockJsPlugin(overrides?: Partial<LanguagePlugin<string>>): LanguagePlugin<string> {
  return {
    id: "mock-js",
    languages: ["javascript"],
    extensions: { ".js": "javascript", ".mjs": "javascript" },
    parse(source) {
      if (source.includes("SYNTAX_ERROR")) {
        throw Object.assign(new Error("Unexpected token"), { line: 2, column: 5 });
      }
      return { ast: source, commentCount: (source.match(/\/\//g) ?? []).length };
    },
    async printToDoc(parsed) {
      return {
        doc: concat([parsed.ast.trim()]),
        printedCommentCount: parsed.commentCount
      };
    },
    verifyReparse(formatted) {
      if (formatted.includes("BROKEN_REPARSE")) {
        throw Object.assign(new Error("Invalid output"), { line: 1, column: 1 });
      }
      return { commentCount: (formatted.match(/\/\//g) ?? []).length };
    },
    ...overrides
  };
}

describe("FormatterRegistry & 6-stage fail-closed orchestrator", () => {
  it("returns UNSUPPORTED_LANGUAGE when no plugin matches extension or languageId", async () => {
    const registry = new FormatterRegistry();
    const res = await formatDocument(registry, {
      source: "print('hi')",
      filePath: "main.py",
      config: BUILT_IN_DEFAULTS
    });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe("UNSUPPORTED_LANGUAGE");
      expect(res.formatted).toBe("print('hi')");
      expect(res.changed).toBe(false);
    }
  });

  it("fails closed with PARSE_ERROR, COMMENT_INTEGRITY_ERROR, POST_FORMAT_PARSE_ERROR, and CONFIG_ERROR", async () => {
    const registry = new FormatterRegistry();
    registry.register(createMockJsPlugin());

    const parseErr = await formatDocument(registry, {
      source: "const a = 1;\nSYNTAX_ERROR",
      languageId: "javascript",
      config: BUILT_IN_DEFAULTS
    });
    expect(parseErr.ok).toBe(false);
    if (!parseErr.ok) {
      expect(parseErr.error.code).toBe("PARSE_ERROR");
      expect(parseErr.error.line).toBe(2);
      expect(parseErr.error.column).toBe(5);
      expect(parseErr.formatted).toBe("const a = 1;\nSYNTAX_ERROR");
    }

    const cfgErr = await formatDocument(registry, {
      source: "const a = 1;",
      languageId: "javascript",
      config: { ...BUILT_IN_DEFAULTS, tabWidth: 99 }
    });
    expect(cfgErr.ok).toBe(false);
    if (!cfgErr.ok) {
      expect(cfgErr.error.code).toBe("CONFIG_ERROR");
    }

    const printCommentDrop = new FormatterRegistry();
    printCommentDrop.register(
      createMockJsPlugin({
        async printToDoc() {
          return { doc: "const a = 1;", printedCommentCount: 0 };
        }
      })
    );
    const dropRes = await formatDocument(printCommentDrop, {
      source: "// keep me\nconst a = 1;",
      languageId: "javascript",
      config: BUILT_IN_DEFAULTS
    });
    expect(dropRes.ok).toBe(false);
    if (!dropRes.ok) {
      expect(dropRes.error.code).toBe("COMMENT_INTEGRITY_ERROR");
    }

    const reparseErr = new FormatterRegistry();
    reparseErr.register(
      createMockJsPlugin({
        async printToDoc() {
          return { doc: "BROKEN_REPARSE", printedCommentCount: 0 };
        }
      })
    );
    const reparseRes = await formatDocument(reparseErr, {
      source: "const a = 1;",
      languageId: "javascript",
      config: BUILT_IN_DEFAULTS
    });
    expect(reparseRes.ok).toBe(false);
    if (!reparseRes.ok) {
      expect(reparseRes.error.code).toBe("POST_FORMAT_PARSE_ERROR");
      expect(reparseRes.formatted).toBe("const a = 1;");
    }

    const reparseCommentMismatch = new FormatterRegistry();
    reparseCommentMismatch.register(
      createMockJsPlugin({
        verifyReparse() {
          return { commentCount: 99 };
        }
      })
    );
    const mismatchRes = await formatDocument(reparseCommentMismatch, {
      source: "// c\nconst a = 1;",
      languageId: "javascript",
      config: BUILT_IN_DEFAULTS
    });
    expect(mismatchRes.ok).toBe(false);
    if (!mismatchRes.ok) {
      expect(mismatchRes.error.code).toBe("COMMENT_INTEGRITY_ERROR");
    }

    // Ensure ConfigValidationError stays exported and distinguishable
    expect(new ConfigValidationError("bad").code).toBe("CONFIG_ERROR");
  });

  it("caches optional plugin.init() across multiple format calls", async () => {
    const initSpy = vi.fn(async () => {});
    const registry = new FormatterRegistry();
    registry.register(createMockJsPlugin({ init: initSpy }));

    await formatDocument(registry, {
      source: "const a = 1;",
      languageId: "javascript",
      config: BUILT_IN_DEFAULTS
    });
    await formatDocument(registry, {
      source: "const b = 2;",
      languageId: "javascript",
      config: BUILT_IN_DEFAULTS
    });
    expect(initSpy).toHaveBeenCalledTimes(1);
  });

  it("handles formatEmbedded printWidth/insertFinalNewline and surfaces EMBEDDED_PARSE_FALLBACK warnings", async () => {
    let seenWidth = 0;
    let seenInsertFinalNewline = true;

    const registry = new FormatterRegistry();
    registry.register(
      createMockJsPlugin({
        async printToDoc(parsed, ctx) {
          seenWidth = ctx.config.printWidth;
          seenInsertFinalNewline = ctx.config.insertFinalNewline;
          if (parsed.ast.includes("BAD_JS")) {
            throw Object.assign(new Error("Invalid JS"), { line: 2, column: 3 });
          }
          return { doc: concat([parsed.ast.trim(), hardline, "done();"]), printedCommentCount: 0 };
        },
        verifyReparse() {
          return { commentCount: 0 };
        }
      })
    );

    const htmlPlugin: LanguagePlugin<string> = {
      id: "mock-html",
      languages: ["html"],
      extensions: { ".html": "html" },
      parse(source) {
        return { ast: source, commentCount: 0 };
      },
      async printToDoc(parsed, ctx) {
        const marker = "<script>";
        const rangeOffset = parsed.ast.indexOf(marker) + marker.length;
        const inner = parsed.ast.slice(rangeOffset, parsed.ast.indexOf("</script>"));
        const embeddedRes = await ctx.formatEmbedded("javascript", inner, {
          baseIndentLevel: 2,
          rangeOffset
        });
        if (!embeddedRes.ok) {
          ctx.warnings.push({
            code: "EMBEDDED_PARSE_FALLBACK",
            message: embeddedRes.error.message,
            languageId: "javascript",
            ...(embeddedRes.error.line !== undefined ? { line: embeddedRes.error.line } : {}),
            ...(embeddedRes.error.column !== undefined ? { column: embeddedRes.error.column } : {})
          });
        }
        const body = embeddedRes.ok ? embeddedRes.formatted : inner;
        return { doc: `<script>${body}</script>`, printedCommentCount: 0 };
      },
      verifyReparse() {
        return { commentCount: 0 };
      }
    };
    registry.register(htmlPlugin);

    // 1. Valid embedded block: deducts baseIndentLevel * tabWidth and disables insertFinalNewline
    const okRes = await formatDocument(registry, {
      source: "<div>\n  <script>ok();</script>\n</div>\n",
      languageId: "html",
      config: { ...BUILT_IN_DEFAULTS, printWidth: 60, tabWidth: 4, insertFinalNewline: true }
    });
    expect(okRes.ok).toBe(true);
    expect(seenWidth).toBe(52);
    expect(seenInsertFinalNewline).toBe(false);
    if (okRes.ok) {
      expect(okRes.formatted).toBe("<script>ok();\ndone();</script>\n");
      expect(okRes.warnings).toBeUndefined();
    }

    // 2. Broken embedded block: maps rangeOffset line/col and surfaces EMBEDDED_PARSE_FALLBACK warning
    const warnSource = "<html>\n<script>\nBAD_JS\n</script>\n</html>\n";
    const warnRes = await formatDocument(registry, {
      source: warnSource,
      languageId: "html",
      config: BUILT_IN_DEFAULTS
    });
    expect(warnRes.ok).toBe(true);
    if (warnRes.ok) {
      expect(warnRes.warnings).toHaveLength(1);
      expect(warnRes.warnings?.[0]?.code).toBe("EMBEDDED_PARSE_FALLBACK");
      // Line 2 of <script> body maps to line 3 of the HTML document (1-based)
      expect(warnRes.warnings?.[0]?.line).toBe(3);
      expect(warnRes.warnings?.[0]?.column).toBe(3);
    }
  });

  it("forwards filePath and merges autoQuoteHints through formatEmbedded", async () => {
    let seenFilePath: string | undefined;
    let seenHints: Record<string, string> | undefined;

    const registry = new FormatterRegistry();
    registry.register(
      createMockJsPlugin({
        async printToDoc(parsed, ctx) {
          seenFilePath = ctx.filePath;
          seenHints = ctx.autoQuoteHints;
          return { doc: parsed.ast.trim(), printedCommentCount: 0 };
        },
        verifyReparse() {
          return { commentCount: 0 };
        }
      })
    );

    const htmlPlugin: LanguagePlugin<string> = {
      id: "mock-html",
      languages: ["html"],
      extensions: { ".html": "html" },
      parse(source) {
        return { ast: source, commentCount: 0 };
      },
      async printToDoc(parsed, ctx) {
        const res = await ctx.formatEmbedded("javascript", "const a = 1;", {
          baseIndentLevel: 1,
          autoQuoteHints: { jsStrings: "double" }
        });
        return { doc: res.formatted, printedCommentCount: 0 };
      },
      verifyReparse() {
        return { commentCount: 0 };
      }
    };
    registry.register(htmlPlugin);

    const res = await formatDocument(registry, {
      source: "<script>const a = 1;</script>",
      languageId: "html",
      filePath: "/workspace/index.html",
      config: BUILT_IN_DEFAULTS,
      autoQuoteHints: { jsImports: "single", jsStrings: "single", htmlAttributes: "double" }
    });

    expect(res.ok).toBe(true);
    expect(seenFilePath).toBe("/workspace/index.html");
    expect(seenHints).toEqual({
      jsImports: "single",
      jsStrings: "double",
      htmlAttributes: "double"
    });
  });

  it("fails closed with INTERNAL_ERROR when plugin.init() or doc printing throws", async () => {
    const initErrRegistry = new FormatterRegistry();
    initErrRegistry.register(
      createMockJsPlugin({
        async init() {
          throw new Error("WASM load failed");
        }
      })
    );
    const initRes = await formatDocument(initErrRegistry, {
      source: "const a = 1;",
      languageId: "javascript",
      config: BUILT_IN_DEFAULTS
    });
    expect(initRes.ok).toBe(false);
    if (!initRes.ok) {
      expect(initRes.error.code).toBe("INTERNAL_ERROR");
    }

    const printDocThrowRegistry = new FormatterRegistry();
    printDocThrowRegistry.register(
      createMockJsPlugin({
        async printToDoc() {
          return {
            doc: {
              get type(): "group" {
                throw new Error("Bad doc getter");
              },
              contents: "",
              shouldBreak: false
            } as never,
            printedCommentCount: 0
          };
        }
      })
    );
    const docRes = await formatDocument(printDocThrowRegistry, {
      source: "const a = 1;",
      languageId: "javascript",
      config: BUILT_IN_DEFAULTS
    });
    expect(docRes.ok).toBe(false);
    if (!docRes.ok) {
      expect(docRes.error.code).toBe("INTERNAL_ERROR");
    }
  });
});

it("takes a new language entirely from its plugin", () => {
  const registry = new FormatterRegistry();
  registry.register(
    createMockJsPlugin({
      languages: ["toml", "toml-lock"],
      extensions: { ".toml": "toml" },
      languageForPath: (path) => (path.endsWith("/lock.toml") ? "toml-lock" : undefined)
    })
  );
  expect(registry.inferLanguageId("C:\\repo\\A.TOML")).toBe("toml");
  expect(registry.inferLanguageId("C:\\repo\\LOCK.toml")).toBe("toml-lock");
  expect(registry.inferLanguageId("/repo/a.ini")).toBeUndefined();
});

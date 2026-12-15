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
import { jsLanguagePlugin } from "@the-zone-beautiful/lang-js";
import {
  cssLanguagePlugin,
  htmlLanguagePlugin,
  webLanguagePlugins
} from "../src/index.js";

const FIXTURES_DIR = resolve(import.meta.dirname, "../../../fixtures");
const WEB_PKG_JSON_PATH = resolve(import.meta.dirname, "../package.json");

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
  { lang: "html", inputPath: "html/input.html", expectedPath: "html/expected.html" },
  { lang: "css", inputPath: "css/input.css", expectedPath: "css/expected.css" },
  { lang: "scss", inputPath: "scss/input.scss", expectedPath: "scss/expected.scss" }
];

const BROKEN_FIXTURES: Array<{ lang: LanguageId; path: string }> = [
  { lang: "html", path: "html/broken.html" },
  { lang: "css", path: "css/broken.css" },
  { lang: "scss", path: "scss/broken.scss" }
];

describe("webLanguagePlugins integration & cross-engine invariant suite", () => {
  const registry = new FormatterRegistry();
  registry.register(jsLanguagePlugin);
  for (const plugin of webLanguagePlugins) {
    registry.register(plugin);
  }

  it("enforces architectural boundary: lang-web has zero dependency on lang-js or prettier", () => {
    const pkg = JSON.parse(readFileSync(WEB_PKG_JSON_PATH, "utf8")) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
      peerDependencies?: Record<string, string>;
    };
    const allDeps = {
      ...(pkg.dependencies ?? {}),
      ...(pkg.devDependencies ?? {}),
      ...(pkg.peerDependencies ?? {})
    };
    expect(allDeps["@the-zone-beautiful/lang-js"]).toBeUndefined();
    expect(allDeps["prettier"]).toBeUndefined();
    expect(webLanguagePlugins).toContain(htmlLanguagePlugin);
    expect(webLanguagePlugins).toContain(cssLanguagePlugin);
  });

  it("matches golden outputs across HTML (with embedded JS/TS/CSS/SCSS), CSS, and SCSS", async () => {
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

  it("partially falls back on broken embedded <script> while formatting surrounding HTML", async () => {
    const src = "<div>\n<p>hi</p>\n<script>const x = {{ bad }};</script>\n</div>\n";
    const res = await formatDocument(registry, {
      source: src,
      filePath: "broken-script.html",
      languageId: "html",
      config: BUILT_IN_DEFAULTS
    });
    expect(res).toMatchObject({ ok: true });
    if (res.ok) {
      expect(res.warnings?.length).toBeGreaterThanOrEqual(1);
      expect(res.warnings?.[0]?.code).toBe("EMBEDDED_PARSE_FALLBACK");
      expect(res.formatted).toContain("const x = {{ bad }};");
      expect(res.formatted).toContain("    <p>hi</p>");
    }
  });

  it("satisfies double-pass idempotency across preserve, collapse, and expand modes", async () => {
    const modes: LineBreakMode[] = ["preserve", "collapse", "expand"];
    for (const fx of VALID_FIXTURES) {
      const input = readFileSync(resolve(FIXTURES_DIR, fx.inputPath), "utf8").replace(/\r\n/g, "\n");
      for (const mode of modes) {
        const cfg = withAllLineBreakModes(mode);
        const pass1 = await formatDocument(registry, {
          source: input,
          filePath: fx.inputPath,
          languageId: fx.lang,
          config: cfg
        });
        expect(pass1.ok).toBe(true);
        if (!pass1.ok) continue;

        const pass2 = await formatDocument(registry, {
          source: pass1.formatted,
          filePath: fx.inputPath,
          languageId: fx.lang,
          config: cfg
        });
        expect(pass2.ok).toBe(true);
        if (pass2.ok) {
          expect(pass2.formatted).toBe(pass1.formatted);
          expect(pass2.changed).toBe(false);
        }
      }
    }
  });

  it("preserves CRLF line endings when endOfLine is auto and fails closed on broken syntax", async () => {
    for (const fx of VALID_FIXTURES) {
      const crlfInput = readFileSync(resolve(FIXTURES_DIR, fx.inputPath), "utf8")
        .replace(/\r\n/g, "\n")
        .replace(/\n/g, "\r\n");
      const res = await formatDocument(registry, {
        source: crlfInput,
        filePath: fx.inputPath,
        languageId: fx.lang,
        config: { ...BUILT_IN_DEFAULTS, endOfLine: "auto" }
      });
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.formatted).toContain("\r\n");
        expect(res.formatted.replace(/\r\n/g, "")).not.toContain("\n");
      }
    }

    for (const broken of BROKEN_FIXTURES) {
      const src = readFileSync(resolve(FIXTURES_DIR, broken.path), "utf8");
      const res = await formatDocument(registry, {
        source: src,
        filePath: broken.path,
        languageId: broken.lang,
        config: BUILT_IN_DEFAULTS
      });
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.error.code).toBe("PARSE_ERROR");
      }
    }
  });
});

import { describe, expect, it } from "vitest";
import {
  BUILT_IN_DEFAULTS,
  FormatterRegistry,
  formatDocument,
  type AutoQuoteHints,
  type LanguageId,
  type ResolvedConfig
} from "@the-zone-beautiful/core";
import { jsLanguagePlugin } from "@the-zone-beautiful/lang-js";
import { webLanguagePlugins } from "../src/index.js";

function createFullRegistry(): FormatterRegistry {
  const registry = new FormatterRegistry();
  registry.register(jsLanguagePlugin);
  for (const p of webLanguagePlugins) {
    registry.register(p);
  }
  return registry;
}

async function formatWeb(
  source: string,
  languageId: LanguageId,
  overrides: Partial<ResolvedConfig> = {},
  autoQuoteHints?: AutoQuoteHints
): Promise<string> {
  const registry = createFullRegistry();
  const config: ResolvedConfig = {
    ...BUILT_IN_DEFAULTS,
    ...overrides,
    lineBreaks: {
      ...BUILT_IN_DEFAULTS.lineBreaks,
      ...(overrides.lineBreaks ?? {})
    }
  };
  const first = await formatDocument(registry, {
    source,
    languageId,
    config,
    ...(autoQuoteHints !== undefined ? { autoQuoteHints } : {})
  });
  expect(first.ok).toBe(true);
  if (!first.ok) {
    throw new Error(first.error.message);
  }
  const second = await formatDocument(registry, {
    source: first.formatted,
    languageId,
    config,
    ...(autoQuoteHints !== undefined ? { autoQuoteHints } : {})
  });
  expect(second.ok).toBe(true);
  if (second.ok) {
    expect(second.formatted).toBe(first.formatted);
  }
  return first.formatted;
}

describe("lang-web v0.2.0 htmlQuotes, embedded coordination, and CSS smart quotes", () => {
  it("separates htmlQuotes cleanly from JS/CSS quotes", async () => {
    const html = `<!DOCTYPE html>
<html lang="en">
<body>
    <div class="box" id='main'>Hello</div>
    <script>
        const msg = "hello";
    </script>
</body>
</html>
`;
    const keptDoubleHtml = await formatWeb(html, "html", {
      quotes: "single",
      htmlQuotes: "double"
    });
    expect(keptDoubleHtml).toContain('<div class="box" id="main">Hello</div>');
    expect(keptDoubleHtml).toContain("const msg = 'hello';");

    const singleHtml = await formatWeb(
      `<div class="box" id="main"></div>\n`,
      "html",
      { htmlQuotes: "single", quotes: "double" }
    );
    expect(singleHtml).toBe(`<div class='box' id='main'></div>\n`);
  });

  it("applies fewest-escapes rule to HTML attributes avoiding unnecessary entities", async () => {
    const outDouble = await formatWeb(
      `<div data-json='{"a":1}' title='plain'></div>\n`,
      "html",
      { htmlQuotes: "double" }
    );
    expect(outDouble).toBe(`<div data-json='{"a":1}' title="plain"></div>\n`);

    const outSingle = await formatWeb(
      `<div title="don't" class="btn"></div>\n`,
      "html",
      { htmlQuotes: "single" }
    );
    expect(outSingle).toBe(`<div title="don't" class='btn'></div>\n`);
  });

  it("coordinates htmlAttributes and multiple embedded script/style blocks under auto mode", async () => {
    const html = `<!DOCTYPE html>
<html lang='en'>
<head>
    <style>
        .a { font-family: 'Inter'; }
    </style>
    <style>
        .b { content: "hi"; }
    </style>
</head>
<body>
    <div class="box"></div>
    <script>
        import x from "./x";
        const a = 'first';
    </script>
    <script>
        import y from './y';
        const b = "second";
    </script>
</body>
</html>
`;
    const fileScoped = await formatWeb(html, "html", {
      quotes: "auto",
      htmlQuotes: "auto",
      autoQuoteMode: "file"
    });
    expect(fileScoped).toContain("<html lang='en'>");
    expect(fileScoped).toContain("<div class='box'></div>");
    expect(fileScoped).toContain("font-family: 'Inter';");
    expect(fileScoped).toContain("content: 'hi';");
    expect(fileScoped).toContain('import x from "./x";');
    expect(fileScoped).toContain('import y from "./y";');
    expect(fileScoped).toContain("const a = 'first';");
    expect(fileScoped).toContain("const b = 'second';");

    const projectHints = await formatWeb(
      `<div class='x'></div>\n<script>const s = "a";</script>\n`,
      "html",
      { quotes: "auto", htmlQuotes: "auto", autoQuoteMode: "project-majority" },
      { htmlAttributes: "double", jsStrings: "single" }
    );
    expect(projectHints).toContain('<div class="x"></div>');
    expect(projectHints).toContain("const s = 'a';");
  });

  it("applies CSS/SCSS fewest-escapes quotes, auto category anchoring, and @charset protection", async () => {
    const css = `@charset "utf-8";\n.a { content: "don't"; }\n.b { font-family: 'Inter'; content: "plain"; }\n`;
    const autoCss = await formatWeb(css, "css", { quotes: "auto", autoQuoteMode: "file" });
    expect(autoCss).toBe(
      `@charset "utf-8";\n.a {\n    content: "don't";\n}\n.b {\n    font-family: 'Inter';\n    content: 'plain';\n}\n`
    );

    const doubleCss = await formatWeb(
      `@charset 'utf-8';\n.a { content: '" "'; content: 'x'; }\n`,
      "css",
      { quotes: "double" }
    );
    expect(doubleCss).toBe(
      `@charset "utf-8";\n.a {\n    content: '" "';\n    content: "x";\n}\n`
    );

    const hintedScss = await formatWeb(
      `$name: "abc";\n.btn { font-family: "Inter"; }\n`,
      "scss",
      { quotes: "auto", autoQuoteMode: "project-majority" },
      { cssStrings: "single" }
    );
    expect(hintedScss).toBe(`$name: 'abc';\n.btn {\n    font-family: 'Inter';\n}\n`);
  });
});

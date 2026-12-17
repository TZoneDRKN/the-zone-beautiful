import { describe, expect, it } from "vitest";
import {
  BUILT_IN_DEFAULTS,
  formatDocument,
  FormatterRegistry,
  type FormatContext,
  type LanguageId,
  type ResolvedConfig
} from "@the-zone-beautiful/core";
import { jsLanguagePlugin } from "@the-zone-beautiful/lang-js";
import {
  cssLanguagePlugin,
  htmlLanguagePlugin,
  webLanguagePlugins
} from "../src/index.js";
import { parseHtmlSource } from "../src/html/parser.js";
import { findHtmlEnclosingRange } from "../src/html/range.js";
import { parseCssSource } from "../src/css/parser.js";
import { findCssEnclosingRange } from "../src/css/range.js";

const registry = new FormatterRegistry();
registry.register(jsLanguagePlugin);
for (const p of webLanguagePlugins) {
  registry.register(p);
}

async function runFormat(
  source: string,
  languageId: LanguageId,
  overrides: Partial<ResolvedConfig> = {}
): Promise<{ formatted: string; warnings: FormatContext["warnings"] }> {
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
    filePath: `test.${languageId}`,
    config
  });
  expect(first.ok, first.ok ? undefined : `${first.error.code}: ${first.error.message}`).toBe(true);
  if (!first.ok) {
    throw new Error(first.error.message);
  }
  const second = await formatDocument(registry, {
    source: first.formatted,
    languageId,
    filePath: `test.${languageId}`,
    config
  });
  expect(second.ok, second.ok ? undefined : `${second.error.code}: ${second.error.message}`).toBe(
    true
  );
  if (second.ok) {
    expect(second.formatted).toBe(first.formatted);
  }
  return { formatted: first.formatted, warnings: [...(first.warnings ?? [])] };
}

describe("Deep audit HTML/CSS/SCSS regression suite", () => {
  it.each(["css", "scss"] as const)("preserves signed %s list values and binary additions", async (languageId) => {
    const { formatted } = await runFormat(".a { margin: +10px +20px; width: calc(10px + 2px); }", languageId);
    expect(formatted).toContain("margin: +10px +20px;");
    expect(formatted).toContain("width: calc(10px + 2px);");
  });

  it("preserves a selector list comma and ignores slashes inside a balanced SCSS URL", async () => {
    const { formatted } = await runFormat(
      ".a // first\n, .b { src: url(http://example.com/a(1)//b.svg) format('woff2'); }", "scss"
    );
    expect(formatted).toMatch(/\.a \/\/ first\n,\s*\.b/);
    expect(parseCssSource(formatted, "scss").root.first).toMatchObject({ selector: expect.stringMatching(/\.a\s*,\s*\.b/) });
    expect(formatted).toContain("url(http://example.com/a(1)//b.svg)");
  });

  it("rejects line comments after CSS declaration colons while allowing URI schemes in values", async () => {
    expect(() => parseCssSource(".a { color:// comment\nred; }", "css")).toThrow(/Single-line/);
    expect((await runFormat(":root { --api: git+https://example.com; }", "css")).formatted)
      .toContain("--api: git+https://example.com;");
  });

  it("keeps fallback text in HTML raw-text elements and collapses block edges under CSS sensitivity", async () => {
    const raw = ["iframe", "noscript", "noembed", "noframes", "xmp"]
      .map((tag) => `<${tag}><p>fallback</p></${tag}>`);
    const source = [...raw, "<p>\n  hello <em>world</em> !\n</p>"].join("\n");
    const { formatted } = await runFormat(source, "html", {
      lineBreaks: { ...BUILT_IN_DEFAULTS.lineBreaks, htmlElements: "collapse" }
    });
    for (const element of raw) expect(formatted).toContain(element);
    expect(formatted).toContain("<p>hello <em>world</em> !</p>");
  });

  it("H1/H2: formats multiline embedded template literals and block comments idempotently and wraps parent siblings on Pass 1", async () => {
    const tplHtml = "<script>\nconst msg = `line1\nline2`;\n</script>\n";
    const tplOut = await runFormat(tplHtml, "html");
    expect(tplOut.formatted).toBe("<script>\n    const msg = `line1\nline2`;\n</script>\n");

    const styleHtml = "<style>\n/*\nline1\nline2\n*/\n.a { color: red; }\n</style>\n";
    const styleOut = await runFormat(styleHtml, "html");
    expect(styleOut.formatted).toContain("    /*\nline1\nline2\n*/");

    const singleLineWrap =
      '<div><p class="very-long-class-name-one very-long-class-name-two very-long-class-name-three">hello</p><p>world</p></div>\n';
    const wrapOut = await runFormat(singleLineWrap, "html");
    expect(wrapOut.formatted).toContain("</p>\n    <p>world</p>");
  });

  it("H3/H5/H6/H7/H8/H9/H10/H12: preserves inline whitespace, doctype, camelCase SVG attrs, trailing spaces in attrs, non-CSS <style>, and ignore scope", async () => {
    const inlineP = '<p>\n    Click <a href="/x">here</a>!\n</p>\n';
    expect((await runFormat(inlineP, "html")).formatted).toBe(inlineP);

    const inlineNewline = "<span><b>a</b>\n<b>b</b></span>\n";
    expect((await runFormat(inlineNewline, "html")).formatted).toBe("<span><b>a</b> <b>b</b></span>\n");

    const synthHead = "<!DOCTYPE html>\n<html>\n<body>\n<p>hi</p>\n</body>\n</html>\n";
    const synthOut = (await runFormat(synthHead, "html")).formatted;
    expect(synthOut).not.toContain("<html>\n\n");

    const svgPreserve = "<svg viewBox='0 0 100 100'><path d='M0 0' /></svg>\n";
    expect((await runFormat(svgPreserve, "html", { htmlQuotes: "preserve" })).formatted).toBe(
      svgPreserve
    );

    const legacyDoctype =
      '<!DOCTYPE html PUBLIC "-//W3C//DTD HTML 4.01//EN" "http://www.w3.org/TR/html4/strict.dtd">\n<html><head></head><body></body></html>\n';
    expect((await runFormat(legacyDoctype, "html")).formatted).toContain(
      '<!DOCTYPE html PUBLIC "-//W3C//DTD HTML 4.01//EN" "http://www.w3.org/TR/html4/strict.dtd">'
    );

    const attrTrailing = '<div title="line1   \nline2"></div>\n';
    expect((await runFormat(attrTrailing, "html")).formatted).toContain('title="line1   \nline2"');

    const lessStyle = '<style lang="less">@color: red; .a { color: @color; }</style>\n';
    const lessOut = await runFormat(lessStyle, "html");
    expect(lessOut.warnings).toHaveLength(0);
    expect(lessOut.formatted).toContain("@color: red;");

    const ignoreText = "<div>\n<!-- tzone-ignore -->\nsome   text\n<div class='a'></div>\n</div>\n";
    const ignoreOut = (await runFormat(ignoreText, "html")).formatted;
    expect(ignoreOut).toContain("some   text");
    expect(ignoreOut).toContain('<div class="a"></div>');

    const angularAttr = '<div *ngIf="ok" [ngClass]="cls">hi</div>\n';
    expect((await runFormat(angularAttr, "html")).formatted).toContain('*ngIf="ok" [ngClass]="cls"');
  });

  it("H4/H11: fails closed on stray closing tags, duplicate attrs, unclosed SVG tags, and snaps <template> ranges", async () => {
    for (const bad of [
      "<div>hello</div></div>\n",
      '<script>const s = "</script>";</script>\n',
      '<div class="a" class="b">hi</div>\n',
      "<svg><g></svg>\n",
      "<div><![if !IE]>hi<![endif]></div>\n"
    ]) {
      const res = await formatDocument(registry, {
        source: bad,
        languageId: "html",
        filePath: "bad.html",
        config: BUILT_IN_DEFAULTS
      });
      expect(res.ok, bad).toBe(false);
    }

    const tplSrc = "<template>\n    <div><span>hi</span></div>\n</template>\n";
    const parsed = parseHtmlSource(tplSrc);
    const dummyCtx: FormatContext = {
      source: tplSrc,
      languageId: "html",
      config: BUILT_IN_DEFAULTS,
      warnings: [],
      async formatEmbedded() {
        throw new Error("not used");
      }
    };
    const spanOff = tplSrc.indexOf("hi");
    const match = findHtmlEnclosingRange(parsed, spanOff, spanOff + 2, dummyCtx);
    expect(match).not.toBeNull();
    expect(tplSrc.slice(match!.startOffset, match!.endOffset)).toBe("<span>hi</span>");
  });

  it("C1-C16: handles CSS/SCSS comments in raws.between, indented tzone-ignore, SCSS // selectors & afterName & !important, unary +, SassDoc, quotes, and reversed ranges", async () => {
    const cssCases = [
      ".a /* before brace */ {\n  color: red;\n}\n",
      ".a {\n  color /* before colon */ : red;\n}\n",
      "@media screen /* before brace */ {\n  .a { color: red; }\n}\n",
      ".outer {\n    /* tzone-ignore */\n    .inner {\n        color:   red;\n    }\n}\n",
      ".outer {\n    /* tzone-ignore-start */\n    .a { color:   red; }\n    /* tzone-ignore-end */\n}\n",
      ".a { z-index: +1; transform: translateX(+10px); width: calc(+10px + 20px); }\n",
      '@supports selector(a[title="x)y"]) { .a { color: red; } }\n',
      ':root { --api: https://example.com; --cfg: {"a": 1, "b": 2}; }\n',
      ".a { background: url(http://example.com/a(1)/b.svg); }\n",
      "/*\na\n\n\nb\n*/\n.a { color: red; }\n"
    ];
    for (const css of cssCases) {
      await runFormat(css, "css");
    }

    expect((await runFormat(".a { z-index: +1; }\n", "css")).formatted).toBe(
      ".a {\n    z-index: +1;\n}\n"
    );
    expect((await runFormat("/*\na\n\n\nb\n*/\n.a { color: red; }\n", "css")).formatted).toContain(
      "/*\na\n\n\nb\n*/"
    );
    expect(
      (await runFormat('[data-a="b" i] { color: red; }\n', "css", { quotes: "single" })).formatted
    ).toContain("[data-a='b' i]");
    expect(
      (
        await runFormat("/* tzone-ignore legacy */\n.a { color:   red; }\n", "css")
      ).formatted
    ).toContain("color:   red;");
    expect(
      (
        await runFormat("\r\n.a { color: red; }\r\n", "css", {
          preserveEdgeBlankLines: true,
          endOfLine: "auto"
        })
      ).formatted.startsWith("\r\n.a")
    ).toBe(true);

    const scssCases = [
      ".a, // first\n.b { color: red; }\n",
      "@media // note\n  screen { .a { color: red; } }\n",
      ".a { color: red !important // note\n; }\n",
      '$x: "hello #{map.get($m, "key")} world";\n',
      "@include foo(($a, $b)...);\n",
      '$m: ("primary": #fff, "secondary": #000);\n',
      "/// @param $x\n.a { color: red; }\n",
      '@supports selector(a[href="https://example.com"]) { .a { color: red; } }\n'
    ];
    for (const scss of scssCases) {
      await runFormat(scss, "scss");
    }

    expect((await runFormat("/// @param $x\n.a { color: red; }\n", "scss")).formatted).toContain(
      "/// @param $x"
    );
    expect((await runFormat("@include foo(($a, $b)...);\n", "scss")).formatted).toContain(
      "@include foo(($a, $b)...);"
    );
    expect((await runFormat('$m: ("primary": #fff);\n', "scss")).formatted).toContain(
      '$m: ("primary": #fff);'
    );

    const revSrc = "$a: 1;\n$b: 2;\n";
    const parsedCss = parseCssSource(revSrc, "scss");
    const revMatch = findCssEnclosingRange(parsedCss, revSrc.length - 1, 0, revSrc);
    expect(revMatch).toEqual({ startOffset: 0, endOffset: revSrc.length, baseIndentLevel: 0 });
  });
});

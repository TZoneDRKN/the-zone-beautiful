import { describe, expect, it } from "vitest";
import {
  BUILT_IN_DEFAULTS,
  detectEndOfLine,
  printDocToString,
  type FormatContext,
  type FormatResult,
  type LanguageId,
  type ResolvedConfig
} from "@the-zone-beautiful/core";
import { parseHtmlSource } from "../src/html/parser.js";
import { printHtmlToDoc } from "../src/html/printer.js";
import { findHtmlEnclosingRange } from "../src/html/range.js";

async function formatHtml(
  source: string,
  overrides: Partial<ResolvedConfig> = {},
  mockEmbedded?: (lang: LanguageId, code: string) => FormatResult
): Promise<{ output: string; warnings: FormatContext["warnings"] }> {
  const config: ResolvedConfig = {
    ...BUILT_IN_DEFAULTS,
    ...overrides,
    lineBreaks: {
      ...BUILT_IN_DEFAULTS.lineBreaks,
      ...(overrides.lineBreaks ?? {})
    }
  };
  const parsed = parseHtmlSource(source);
  const warnings: FormatContext["warnings"] = [];
  const ctx: FormatContext = {
    source,
    languageId: "html",
    config,
    warnings,
    async formatEmbedded(lang, code, opts) {
      if (mockEmbedded) {
        const res = mockEmbedded(lang, code);
        if (res.ok && opts?.indentOutput && (opts.baseIndentLevel ?? 0) > 0) {
          const pad = " ".repeat((opts.baseIndentLevel ?? 0) * config.tabWidth);
          const indented = res.formatted
            .split("\n")
            .map((l) => (l.length > 0 ? `${pad}${l}` : ""))
            .join("\n");
          return { ...res, formatted: indented };
        }
        return res;
      }
      return { ok: true, formatted: code.trim(), changed: true, languageId: lang };
    }
  };
  const { doc, printedCommentCount } = await printHtmlToDoc(parsed, ctx);
  expect(printedCommentCount).toBe(parsed.commentCount);
  return {
    output: printDocToString(doc, config, detectEndOfLine(source)),
    warnings
  };
}

describe("HTML printer, entities, whitespace modes & embedded delegation", () => {
  it("honors htmlWhitespaceSensitivity across css, strict, and ignore", async () => {
    const inlineHtml = "<p><span>a</span> <span>b</span><span>c</span></p>\n";
    expect((await formatHtml(inlineHtml, { htmlWhitespaceSensitivity: "css" })).output).toBe(
      inlineHtml
    );

    const blockHtml = "<div>\n  <p>hi</p>\n\n\n  <p>bye</p>\n</div>\n";
    expect((await formatHtml(blockHtml, { maxBlankLines: 1 })).output).toBe(
      "<div>\n    <p>hi</p>\n\n    <p>bye</p>\n</div>\n"
    );

    const strictHtml = "<p><span>a</span></p>\n";
    expect((await formatHtml(strictHtml, { htmlWhitespaceSensitivity: "strict" })).output).toBe(
      "<p><span>a</span></p>\n"
    );
    expect(
      (
        await formatHtml("<div><span>a</span></div>\n", {
          htmlWhitespaceSensitivity: "ignore",
          lineBreaks: { ...BUILT_IN_DEFAULTS.lineBreaks, htmlElements: "expand" }
        })
      ).output
    ).toBe("<div>\n    <span>\n        a\n    </span>\n</div>\n");
  });

  it("keeps preformatted tags verbatim, preserves entities, boolean attrs, and attribute quotes", async () => {
    const pre = "<pre>\n  line 1  \n\n\n  line 2\n</pre>\n";
    expect((await formatHtml(pre)).output).toBe(pre);

    const entitiesAndAttrs = '<input type="text" disabled data-val="&lt;b&gt; &amp; &quot;">\n';
    expect((await formatHtml(entitiesAndAttrs, { htmlQuotes: "double" })).output).toBe(
      "<input type=\"text\" disabled data-val='&lt;b&gt; &amp; \"'>\n"
    );
    expect((await formatHtml(entitiesAndAttrs, { htmlQuotes: "single" })).output).toBe(
      "<input type='text' disabled data-val='&lt;b&gt; &amp; \"'>\n"
    );
    expect(
      (await formatHtml("<div id='keep' class=\"both\"></div>\n", { htmlQuotes: "preserve" })).output
    ).toBe("<div id='keep' class=\"both\"></div>\n");
  });

  it("supports htmlElements, htmlAttributes, bracketSameLine, singleAttributePerLine, and tzone-ignore", async () => {
    const multiAttrs = '<button\n  id="ok" class="btn"\n  disabled\n>Save</button>\n';
    expect(
      (await formatHtml(multiAttrs, { singleAttributePerLine: true, bracketSameLine: true })).output
    ).toBe('<button\n    id="ok"\n    class="btn"\n    disabled>Save</button>\n');

    expect(
      (
        await formatHtml('<div class="a" id="b">hi</div>\n', {
          lineBreaks: { ...BUILT_IN_DEFAULTS.lineBreaks, htmlElements: "expand", htmlAttributes: "expand" }
        })
      ).output
    ).toBe('<div\n    class="a"\n    id="b"\n>\n    hi\n</div>\n');

    const ignored = [
      "<div>",
      "    <!-- tzone-ignore -->",
      "    <span   id='raw'  >  untouched  </span>",
      "    <!-- tzone-ignore-start -->",
      "    <p   class='x'>raw range</p>",
      "    <!-- tzone-ignore-end -->",
      "</div>",
      ""
    ].join("\n");
    expect((await formatHtml(ignored)).output).toBe(ignored);
  });

  it("delegates <script>/<style>, skips application/json, and falls back partially on broken embedded syntax", async () => {
    const embeddedCalls: Array<{ lang: LanguageId; code: string }> = [];
    const html = [
      '<script type="application/json">{"a":1}</script>',
      '<script lang="ts">const x:number=1;</script>',
      '<style lang="scss">.a{color:red;}</style>',
      ""
    ].join("\n");

    const res = await formatHtml(html, {}, (lang, code) => {
      embeddedCalls.push({ lang, code });
      return {
        ok: true,
        formatted: lang === "typescript" ? "const x: number = 1;" : ".a {\n    color: red;\n}",
        changed: true,
        languageId: lang
      };
    });

    expect(embeddedCalls.map((c) => c.lang)).toEqual(["typescript", "scss"]);
    expect(res.warnings).toEqual([]);
    expect(res.output).toContain('<script type="application/json">{"a":1}</script>');
    expect(res.output).toContain("<script lang=\"ts\">\n    const x: number = 1;\n</script>");

    const brokenHtml = "<div>\n  <script>\n    const x = {{ bad }};\n  </script>\n</div>\n";
    const fallbackRes = await formatHtml(brokenHtml, {}, (lang) => ({
      ok: false,
      formatted: "",
      changed: false,
      error: { code: "PARSE_ERROR", message: "Unexpected token", line: 2, column: 15, languageId: lang }
    }));

    expect(fallbackRes.warnings).toHaveLength(1);
    expect(fallbackRes.warnings[0]!.code).toBe("EMBEDDED_PARSE_FALLBACK");
    expect(fallbackRes.output).toContain("const x = {{ bad }};");
    expect(fallbackRes.output.startsWith("<div>\n")).toBe(true);
  });

  it("resolves enclosing HTML elements and embedded <script>/<style> ranges in findHtmlEnclosingRange", () => {
    const html = "<div>\n    <script>\n        const x = 1;\n    </script>\n</div>\n";
    const parsed = parseHtmlSource(html);
    const dummyCtx: FormatContext = {
      source: html,
      languageId: "html",
      config: BUILT_IN_DEFAULTS,
      warnings: [],
      async formatEmbedded() {
        throw new Error("not used");
      }
    };

    const scriptInnerOffset = html.indexOf("const x");
    const embeddedMatch = findHtmlEnclosingRange(parsed, scriptInnerOffset, scriptInnerOffset + 5, dummyCtx);
    expect(embeddedMatch).not.toBeNull();
    expect(embeddedMatch!.embedded?.languageId).toBe("javascript");

    const divOffset = html.indexOf("<script>");
    const divMatch = findHtmlEnclosingRange(parsed, divOffset - 2, divOffset + 3, dummyCtx);
    expect(divMatch).not.toBeNull();
    expect(html.slice(divMatch!.startOffset, divMatch!.endOffset)).toContain("<div>");
  });

  it("emits explicit closing tags for HTML5 optional end tags idempotently", async () => {
    const legacy = "<ul>\n  <li>one\n  <li>two\n</ul>\n";
    const first = (await formatHtml(legacy)).output;
    expect(first).toContain("<li>one</li>");
    expect(first).toContain("<li>two</li>");
    const second = (await formatHtml(first)).output;
    expect(second).toBe(first);

    const paragraphs = "<div><p>first<p>second</div>";
    const pFirst = (await formatHtml(paragraphs)).output;
    expect(pFirst).toBe("<div><p>first</p><p>second</p></div>\n");
    expect((await formatHtml(pFirst)).output).toBe(pFirst);
  });

  it.each([
    ["<ul>\n<li>a\n<ul>\n<li>b\n</ul>\n<li>c\n</ul>\n", "<ul>\n<li>a\n<ul>\n<li>b</li>\n</ul>\n</li>\n<li>c</li>\n</ul>\n"],
    ["<p>a\n\n<p>b\n", "<p>a</p>\n\n<p>b</p>\n"],
    ["<table>\n<tr><td>a\n\n<tr><td>b\n</table>\n", "<table>\n<tr><td>a</td></tr>\n\n<tr><td>b</td></tr>\n</table>\n"],
    ["<head>\n<title>t</title>\n<body>\n<p>x\n", "<head>\n<title>t</title>\n</head>\n<body>\n<p>x</p>\n</body>\n"],
    ["<p>one\ntwo\n<p>three\n", "<p>one\ntwo</p>\n<p>three</p>\n"]
  ])("formats omitted end tags like explicit ones: %j", async (omitted, explicit) => {
    const first = (await formatHtml(omitted)).output;
    expect(first).toBe((await formatHtml(explicit)).output);
    expect((await formatHtml(first)).output).toBe(first);
  });

  it("does not grow an ignored element whose end tag is omitted", async () => {
    const first = (await formatHtml("<ul>\n<!-- tzone-ignore -->\n<li>a   x\n<li>b\n</ul>\n")).output;
    expect(first).toBe("<ul>\n    <!-- tzone-ignore -->\n    <li>a   x\n    <li>b</li>\n</ul>\n");
    expect((await formatHtml(first)).output).toBe(first);
  });

  it("treats an implied <tbody> or <colgroup> as transparent", async () => {
    const oneLine = "<table><tr><td>a</td></tr><tr><td>b</td></tr></table>\n";
    expect((await formatHtml(oneLine)).output).toBe(oneLine);

    const script = "<table>\n<tr>\n<td>\n<script>\na();\n</script>\n</td>\n</tr>\n</table>\n";
    const embedded = await formatHtml(script, {}, () => ({
      ok: true,
      formatted: "a();",
      changed: true,
      languageId: "javascript"
    }));
    expect(embedded.output).toContain("\n            <script>\n                a();\n");

    const columns = "<table><col><tr><td>a</td></tr></table>\n";
    expect((await formatHtml(columns)).output).toBe(columns);
  });

  it("keeps the content of an ignored <body> whose end tag is omitted", async () => {
    const first = (await formatHtml("<html>\n<!-- tzone-ignore -->\n<body>\n<p>keep me\n")).output;
    expect(first).toContain("<body>\n<p>keep me");
    expect((await formatHtml(first)).output).toBe(first);
  });

  it("ends a range at the content of an element whose end tag is omitted", () => {
    const html = "<ul>\n<li>one\n<li>two\n</ul>\n";
    const ctx = { source: html, config: BUILT_IN_DEFAULTS } as FormatContext;
    const at = html.indexOf("one");
    const match = findHtmlEnclosingRange(parseHtmlSource(html), at, at + 3, ctx);
    expect(html.slice(match!.startOffset, match!.endOffset)).toBe("<li>one");
  });
});

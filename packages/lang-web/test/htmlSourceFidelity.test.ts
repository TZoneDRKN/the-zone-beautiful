import { describe, expect, it } from "vitest";
import {
  BUILT_IN_DEFAULTS,
  detectEndOfLine,
  printDocToString,
  type FormatContext
} from "@the-zone-beautiful/core";
import { parseHtmlSource } from "../src/html/parser.js";
import { printHtmlToDoc } from "../src/html/printer.js";

async function formatHtml(source: string): Promise<string> {
  const parsed = parseHtmlSource(source);
  const ctx: FormatContext = {
    source,
    languageId: "html",
    config: BUILT_IN_DEFAULTS,
    warnings: [],
    formatEmbedded: async (_lang, code) => ({
      ok: true,
      formatted: code,
      changed: false,
      languageId: "javascript"
    })
  };
  const { doc } = await printHtmlToDoc(parsed, ctx);
  return printDocToString(doc, BUILT_IN_DEFAULTS, detectEndOfLine(source));
}

describe("HTML output stays faithful to the source", () => {
  it("keeps character references in text instead of decoding them", async () => {
    expect(await formatHtml("<p>a&nbsp;b &copy; &#169; &quot;q&quot;</p>\n")).toBe(
      "<p>a&nbsp;b &copy; &#169; &quot;q&quot;</p>\n"
    );
  });

  it("keeps character references in attribute values", async () => {
    expect(await formatHtml('<a title="a &amp; b &nbsp;">x</a>\n')).toBe(
      '<a title="a &amp; b &nbsp;">x</a>\n'
    );
  });

  it("does not insert an implied <tbody>", async () => {
    expect(await formatHtml("<table><tr><td>a</td></tr></table>\n")).toBe(
      "<table><tr><td>a</td></tr></table>\n"
    );
  });

  it("keeps an explicit <tbody>", async () => {
    expect(await formatHtml("<table><tbody><tr><td>a</td></tr></tbody></table>\n")).toBe(
      "<table><tbody><tr><td>a</td></tr></tbody></table>\n"
    );
  });
});

describe("adjacent inline elements keep their (lack of) whitespace", () => {
  it("does not add a line break between inline siblings at the document root", async () => {
    expect(await formatHtml("<a href=x>a</a><a href=y>b</a>\n")).toBe(
      '<a href="x">a</a><a href="y">b</a>\n'
    );
    expect(await formatHtml("<button>a</button><button>b</button>\n")).toBe(
      "<button>a</button><button>b</button>\n"
    );
  });

  it("still separates block elements with a line break", async () => {
    expect(await formatHtml("<p>a</p><p>b</p>\n")).toBe("<p>a</p>\n<p>b</p>\n");
  });
});

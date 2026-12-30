import { describe, expect, it } from "vitest";
import { BUILT_IN_DEFAULTS, formatDocument, FormatterRegistry } from "@the-zone-beautiful/core";
import { webLanguagePlugins } from "../src/index.js";

const registry = new FormatterRegistry();
for (const plugin of webLanguagePlugins) {
  registry.register(plugin);
}

const run = (source: string) =>
  formatDocument(registry, { source, filePath: "page.html", config: BUILT_IN_DEFAULTS });

/** Formats twice and checks the second pass changes nothing. */
async function format(source: string): Promise<string> {
  const first = await run(source);
  if (!first.ok) {
    throw new Error(`${first.error.code}: ${first.error.message}`);
  }
  const second = await run(first.formatted);
  expect(second.ok && second.formatted).toBe(first.formatted);
  return first.formatted;
}

const lines = (...rows: string[]): string => rows.join("\n") + "\n";

describe("text at the end of <body>", () => {
  it.each([
    ["<body>a</body>\n", "<body>a</body>\n"],
    ["<body >a\n", "<body>a</body>\n"],
    ["<body>a b</body>", "<body>a b</body>\n"],
    ["<body>a</body><!-- c -->\n", "<body>a</body>\n<!-- c -->\n"],
    [
      lines("<!DOCTYPE html>", "<html>", "<body>", "  Hello", "</body>", "</html>"),
      lines("<!DOCTYPE html>", "<html>", "    <body>", "        Hello", "    </body>", "</html>")
    ],
    [lines("<head><title>t</title></head>", "<body>a</body>"), lines("<head><title>t</title></head>", "<body>a</body>")]
  ])("is formatted (%j)", async (source, expected) => {
    expect(await format(source)).toBe(expected);
  });

  it("keeps closing-tag text that is literal inside a raw text element", async () => {
    expect(await format("<title>a</body></title>\n<body>x</body>\n")).toContain("<title>a</body></title>");
  });

  it("still refuses a page with content after </body>, so nothing is moved or lost", async () => {
    const result = await run("<body>a</body>b\n");
    expect(result.ok).toBe(false);
  });
});

describe("omitted end tags before </body> or </html>", () => {
  it.each([
    "<html><body><p>a</html>\n",
    "<html>\n<body>\n<p>a\n</html>\n",
    "<html><body><ul><li>a</ul><p>b</html>\n",
    "<html>\n<body>\n<p>a\n</body>\n</html>\n",
    "<html><title>t</title><p></html>\n"
  ])("never turns a closing tag into visible text (%j)", async (source) => {
    const formatted = await format(source);
    expect(formatted).not.toContain("&lt;");
    expect(formatted.match(/<\/html>/g)).toHaveLength(1);
  });
});

it("keeps a paragraph on one line when only </body> follows it", async () => {
  expect(await format("<body>\n<p>a\n</body>\n")).toBe("<body>\n    <p>a</p>\n</body>\n");
});

describe("second format", () => {
  const long = "that keeps going on and on until it passes the usual limit of a line";

  it.each([
    `<p>See <img src="images/a-rather-long-file-name.png" alt="A description"> ${long}.</p>\n`,
    `<h2><em><img a="">${long} <br></em></h2>\n`
  ])("does not re-break a parent because a child tag wrapped its attributes (%j)", async (source) => {
    await format(source);
  });

  it("does not indent the first text of a broken element twice in ignore mode", async () => {
    const config = { ...BUILT_IN_DEFAULTS, htmlWhitespaceSensitivity: "ignore" as const, lineBreaks: { ...BUILT_IN_DEFAULTS.lineBreaks, htmlElements: "collapse" as const } };
    const once = await formatDocument(registry, { source: '<p>1\n<em><br\nc="" t=""></em></p>\n', filePath: "page.html", config });
    const twice = await formatDocument(registry, { source: once.ok ? once.formatted : "", filePath: "page.html", config });
    expect(twice.ok && twice.formatted).toBe(once.ok && once.formatted);
  });
});

it("keeps spaces within a line when formatting adds a break around the text", async () => {
  expect(await format("<div>two  spaces<p>x</p>\n</div>\n")).toBe("<div>\n    two  spaces<p>x</p>\n</div>\n");
  expect(await format("Hello  world")).toBe("Hello  world\n");
});

describe("non-default line break settings", () => {
  const stable = async (source: string, sensitivity: "css" | "ignore", htmlElements: "preserve" | "expand") => {
    const config = { ...BUILT_IN_DEFAULTS, htmlWhitespaceSensitivity: sensitivity, lineBreaks: { ...BUILT_IN_DEFAULTS.lineBreaks, htmlElements } };
    const once = await formatDocument(registry, { source, filePath: "page.html", config });
    const formatted = once.ok ? once.formatted : "";
    const twice = await formatDocument(registry, { source: formatted, filePath: "page.html", config });
    expect(twice.ok && twice.formatted).toBe(formatted);
  };

  it.each(['<select><option value="1">One</option></select>\n', "<button><div>a</div></button>\n"])(
    "expands an inline parent of an expanded block at once (%j)",
    (source) => stable(source, "css", "expand")
  );

  it("does not add a space next to a line break in ignore mode", () =>
    stable('<em><a href="#">link</a> and a long sentence that keeps going on and on until it passes the usual limit of a line</em>\n', "ignore", "preserve"));
});

it("keeps the edge spaces of a one-line element in ignore mode", async () => {
  const config = { ...BUILT_IN_DEFAULTS, htmlWhitespaceSensitivity: "ignore" as const };
  const result = await formatDocument(registry, { source: "<p> a </p>\n", filePath: "page.html", config });
  expect(result.ok && result.formatted).toBe("<p> a </p>\n");
});

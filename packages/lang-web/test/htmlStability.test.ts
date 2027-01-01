import { describe, expect, it } from "vitest";
import { BUILT_IN_DEFAULTS, formatDocument, FormatterRegistry } from "@the-zone-beautiful/core";
import { webLanguagePlugins } from "../src/index.js";

const registry = new FormatterRegistry();
for (const plugin of webLanguagePlugins) {
  registry.register(plugin);
}

const run = (source: string, config: Partial<typeof BUILT_IN_DEFAULTS> = {}) =>
  formatDocument(registry, { source, filePath: "page.html", config: { ...BUILT_IN_DEFAULTS, ...config } });

/** Formats twice and checks the second pass changes nothing. */
async function format(source: string, config: Partial<typeof BUILT_IN_DEFAULTS> = {}): Promise<string> {
  const first = await run(source, config);
  if (!first.ok) {
    throw new Error(`${first.error.code}: ${first.error.message}`);
  }
  const second = await run(first.formatted, config);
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

describe("expand mode with a block inside an inline element", () => {
  const config = (sensitivity: "css" | "strict") => ({
    ...BUILT_IN_DEFAULTS,
    htmlWhitespaceSensitivity: sensitivity,
    lineBreaks: { ...BUILT_IN_DEFAULTS.lineBreaks, htmlElements: "expand" as const }
  });

  it.each(["css", "strict"] as const)("settles at once for icons in buttons (%s)", async (sensitivity) => {
    for (const source of ['<button><svg><path d="M0 0"/></svg></button>\n', "<dl><button><svg><path/></svg></button></dl>\na\n"]) {
      const once = await formatDocument(registry, { source, filePath: "page.html", config: config(sensitivity) });
      const formatted = once.ok ? once.formatted : "";
      const twice = await formatDocument(registry, { source: formatted, filePath: "page.html", config: config(sensitivity) });
      expect(twice.ok && twice.formatted).toBe(formatted);
    }
  });
});

it.each(["<thead>;\n", "<tr>\na ", "<tbody >a\n"])("does not let a stray table tag own the text moved out of it (%j)", async (source) => {
  await format(source);
});

describe("a tag the parser ignores", () => {
  it.each([
    "<div>\n<td>\n<p>a</p>\n</div>\n",
    "<div><caption>a</div>\n",
    '<body>\n<p>a</p>\n<body class="x">\n</body>\n',
    '<!DOCTYPE html>\n<html>\n<body>\n<p>a</p>\n<html lang="pt">\n</body>\n</html>\n',
    "<ul>\n<tr>\n<li>a</li>\n</ul>\n",
    "<form><form></form>\n",
    "<template><div><caption>a</div></template>\n"
  ])("is never deleted: the file is refused instead (%j)", async (source) => {
    const result = await run(source);
    expect(result.ok).toBe(false);
  });

  it("does not refuse tags the parser only moves or rebuilds", async () => {
    for (const source of [
      "<table><form></form><tr><td>a</td></tr></table>\n",
      "<p><b>a<p>b</b></p>\n",
      "<svg><style>.a{}</style></svg>\n",
      "<textarea><caption></textarea>\n",
      '<a title="<caption>">x</a>\n'
    ]) {
      const result = await run(source);
      expect(result.ok ? "" : result.error.message).not.toMatch(/would be lost/);
    }
  });
});

describe("a block that breaks on width inside an inline element", () => {
  const icon = '<path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2z"/>';

  it.each([
    `<button class="btn btn-primary" type="button"><svg viewBox="0 0 24 24">${icon}</svg></button>\n`,
    `<div><span class="icon"><svg>${icon}</svg></span></div>\n`,
    `<div>Press <span class="icon"><svg viewBox="0 0 24 24">${icon}</svg></span> to continue</div>\n`,
    '<label class="a-very-long-class-name another-very-long-class-name"><ul><li>a list inside a label</li></ul></label>\n'
  ])("is laid out at once (%j)", async (source) => {
    for (const htmlWhitespaceSensitivity of ["css", "strict"] as const) {
      const config = { ...BUILT_IN_DEFAULTS, htmlWhitespaceSensitivity };
      const once = await formatDocument(registry, { source, filePath: "page.html", config });
      const formatted = once.ok ? once.formatted : "";
      const twice = await formatDocument(registry, { source: formatted, filePath: "page.html", config });
      expect(twice.ok && twice.formatted).toBe(formatted);
    }
  });

  it("stays on one line when it fits", async () => {
    for (const source of ['<button><svg><path d="M0 0" /></svg></button>\n', "<div> a <span><svg><g></g></svg></span> b </div>\n"]) {
      expect(await format(source)).toBe(source);
    }
  });
});

describe("lines that overflow after multi-line content", () => {
  const long = `<span d></span><em>${"a".repeat(47)}</em><span d></span>`;

  it.each([
    ["<textarea>", "<textarea>a\nb</textarea>"],
    ["<pre>", "<pre>a\nb</pre>"],
    ["a comment", "<!--a\nb-->"]
  ])("gets the final layout on the first pass after %s", async (_name, block) => {
    const lineBreaks = { ...BUILT_IN_DEFAULTS.lineBreaks, htmlElements: "collapse" as const };
    // format() itself checks that a second pass changes nothing.
    await format(`<div><div>${block}${long}</div></div>\n`, { lineBreaks });
  });

  it("leaves the inside of a multi-line comment as written", async () => {
    const source = "<div>\n    <!--a   \n\n\n\n\nb-->\n</div>\n";
    expect(await format(source)).toBe(source);
  });
});

describe("preserveEdgeBlankLines without a final newline", () => {
  const overrides = { preserveEdgeBlankLines: true, insertFinalNewline: false };

  it.each(["a.css", "a.scss"])("drops the blank last line of %s, which could not be read back", async (filePath) => {
    const run = (source: string) =>
      formatDocument(registry, { source, filePath, config: { ...BUILT_IN_DEFAULTS, ...overrides } });
    const first = await run("\n\na {}\n\n\n");
    expect(first.formatted).toBe("\na {}");
    expect((await run(first.formatted)).formatted).toBe(first.formatted);
  });

  it("keeps it inside <style>, where the closing tag follows", async () => {
    const source = "<style>\n\na {}\n\n</style>";
    expect(await format(source, overrides)).toBe(source);
  });
});

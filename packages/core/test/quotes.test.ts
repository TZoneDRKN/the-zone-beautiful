import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { IgnoreResolver } from "../src/config/ignore.js";
import { ConfigLoader } from "../src/config/loader.js";
import {
  chooseSmartQuote,
  isNeutralQuoteContent,
  rewriteStringLiteralWithSmartQuotes
} from "../src/quotes/helpers.js";
import { ProjectQuoteScanner } from "../src/quotes/projectScanner.js";
import { scanSourceQuotes } from "../src/quotes/scanner.js";

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "tzb-quotes-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("Smart quote helpers", () => {
  it("keeps alternate delimiter under fewest-escapes rule when desired quote appears alone inside", () => {
    expect(chooseSmartQuote('" "', "double")).toBe("single");
    expect(chooseSmartQuote("don't", "single")).toBe("double");
    expect(chooseSmartQuote("hello", "double")).toBe("double");
    expect(chooseSmartQuote("both ' and \"", "single")).toBe("single");
  });

  it("identifies neutral forced-opposite strings accurately", () => {
    expect(isNeutralQuoteContent('" "', "'")).toBe(true);
    expect(isNeutralQuoteContent("don't", '"')).toBe(true);
    expect(isNeutralQuoteContent("hello", "'")).toBe(false);
    expect(isNeutralQuoteContent("don't say \"hi\"", '"')).toBe(false);
  });

  it("rewrites string literals preserving non-quote escapes and applying fewest-escapes", () => {
    expect(rewriteStringLiteralWithSmartQuotes("'\" \"'", "double")).toBe("'\" \"'");
    expect(rewriteStringLiteralWithSmartQuotes("\"don't\"", "single")).toBe("\"don't\"");
    expect(rewriteStringLiteralWithSmartQuotes("\"hello\\nworld\"", "single")).toBe(
      "'hello\\nworld'"
    );
    expect(rewriteStringLiteralWithSmartQuotes("'it\\'s ok'", "double")).toBe('"it\'s ok"');
    expect(rewriteStringLiteralWithSmartQuotes("'don\\'t'", "preserve")).toBe("'don\\'t'");
  });
});

describe("scanSourceQuotes lightweight scanner", () => {
  it("separates jsImports, jsStrings, jsxAttributes and skips neutral strings and comments", () => {
    const tsx = `
      // import a from "ignored-comment";
      /* const x = "ignored-block"; */
      const msg = "don't";
      import Foo from './Foo';
      import Bar from "./Bar";
      const label = 'ok';
      const second = "fix";
      const tpl = \`raw text \${'inside-tpl'}\`;
      const el = <Foo className="btn" title='Say "hi"' data-x={'expr'} />;
    `;
    const result = scanSourceQuotes(tsx, "typescriptreact");
    expect(result.anchors.jsImports).toBe("single");
    expect(result.anchors.jsStrings).toBe("single");
    expect(result.anchors.jsxAttributes).toBe("double");
    expect(result.counts.jsImports).toEqual({ single: 1, double: 1 });
    expect(result.counts.jsStrings).toEqual({ single: 3, double: 1 });
    expect(result.counts.jsxAttributes).toEqual({ single: 0, double: 1 });
  });

  it("scans HTML attributes and CSS strings (excluding @charset)", () => {
    const html = `<!doctype html><div class="box" data-json='{"a":1}' id="main"></div>`;
    const htmlScan = scanSourceQuotes(html, "html");
    expect(htmlScan.anchors.htmlAttributes).toBe("double");
    expect(htmlScan.counts.htmlAttributes).toEqual({ single: 0, double: 2 });

    const css = `@charset "utf-8";\n.a { content: "don't"; }\n.b { font-family: 'Inter'; content: "plain"; }`;
    const cssScan = scanSourceQuotes(css, "css");
    expect(cssScan.anchors.cssStrings).toBe("single");
    expect(cssScan.counts.cssStrings).toEqual({ single: 1, double: 1 });
  });

  it("handles JSX child apostrophes, self-closing props, JS division, and multiline HTML attrs without aborting scan", () => {
    const jsxAndDiv = `
      const r = a / b;
      const page = (
        <div>
          <Foo disabled />
          <Bar x={1} />
          <p>User's profile & "notes"</p>
        </div>
      );
      const tail = 'after-jsx';
    `;
    const jsRes = scanSourceQuotes(jsxAndDiv, "typescriptreact");
    expect(jsRes.anchors.jsStrings).toBe("single");
    expect(jsRes.counts.jsStrings).toEqual({ single: 1, double: 0 });

    const multilineHtml = `<div title="line1\nline2" class='a' id='b'></div>`;
    const htmlRes = scanSourceQuotes(multilineHtml, "html");
    expect(htmlRes.anchors.htmlAttributes).toBe("double");
    expect(htmlRes.counts.htmlAttributes).toEqual({ single: 2, double: 1 });
  });

  it("handles JSX tag comments, generic JSX components, DOCTYPE/CDATA in HTML, and string import aliases", () => {
    const tsxWithCommentsAndGenerics = `
      const x = (
        <List<Item>
          // don't break
          className="foo"
        />
      );
      const a = 'hello';
      const b = 'world';
    `;
    const tsxRes = scanSourceQuotes(tsxWithCommentsAndGenerics, "typescriptreact");
    expect(tsxRes.anchors.jsxAttributes).toBe("double");
    expect(tsxRes.anchors.jsStrings).toBe("single");
    expect(tsxRes.counts.jsStrings).toEqual({ single: 2, double: 0 });

    const htmlDoctype = `<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0//EN" "http://x">\n<div class='a'></div>`;
    const htmlRes = scanSourceQuotes(htmlDoctype, "html");
    expect(htmlRes.anchors.htmlAttributes).toBe("single");
    expect(htmlRes.counts.htmlAttributes).toEqual({ single: 1, double: 0 });

    const stringAlias = `import { "a-b" as ab } from 'mod';\ndeclare module "foo" { import x from 'bar'; }\nconst s = "str";`;
    const jsRes = scanSourceQuotes(stringAlias, "typescript");
    expect(jsRes.anchors.jsImports).toBe("double");
    expect(jsRes.counts.jsImports).toEqual({ single: 2, double: 1 });
  });

  it("classifies import names, attributes, require references, and JSX string type arguments", () => {
    const source = [
      'import { "a-b" as ab } from "mod" with { type: \'json\' }',
      "import fs = require('node:fs')",
      'export { "a-b" as "a-c" } from "mod"',
      "const lazy = import('lazy')",
      'const element = <List<\'a\'> className="b" />'
    ].join("\n");
    const { counts } = scanSourceQuotes(source, "typescriptreact");
    expect(counts.jsImports).toEqual({ single: 2, double: 5 });
    expect(counts.jsStrings).toEqual({ single: 2, double: 0 });
    expect(counts.jsxAttributes).toEqual({ single: 0, double: 1 });
  });

  it.each([
    'export type Foo = { a: "bar" };',
    'export = { a: "bar" };',
    'export namespace N { const x = "bar"; }',
    'export module N { const x = "bar"; }',
    'export declare namespace N { type T = "bar"; }'
  ])("classifies strings in %s as jsStrings", (source) => {
    const { anchors, counts } = scanSourceQuotes(source, "typescript");
    expect(anchors.jsImports).toBeUndefined();
    expect(anchors.jsStrings).toBe("double");
    expect(counts.jsImports).toEqual({ single: 0, double: 0 });
    expect(counts.jsStrings).toEqual({ single: 0, double: 1 });
  });

  it("keeps type re-exports and contextual module names in jsImports", () => {
    const source = [
      'export type { T } from "types";',
      'export * as namespace from "exports";',
      'import module from "dependency";'
    ].join("\n");
    const { counts } = scanSourceQuotes(source, "typescript");
    expect(counts.jsImports).toEqual({ single: 0, double: 3 });
    expect(counts.jsStrings).toEqual({ single: 0, double: 0 });
  });

  it("scans quoted URLs and strings after unquoted SCSS URLs", () => {
    const source = '.a { src: url(https://example.com/f(1)//g.woff2) format(\'woff2\'), url("other"); }';
    expect(scanSourceQuotes(source, "scss").counts.cssStrings).toEqual({ single: 1, double: 1 });
  });
});

describe("ProjectQuoteScanner", () => {
  it("computes per-category majority while respecting ignores and override opt-outs", async () => {
    const root = createTempDir();
    mkdirSync(join(root, "src"), { recursive: true });
    mkdirSync(join(root, "legacy"), { recursive: true });
    mkdirSync(join(root, "ignored"), { recursive: true });

    writeFileSync(join(root, ".tzonebeautifulignore"), "ignored/\n", "utf8");
    writeFileSync(
      join(root, ".tzonebeautiful.json"),
      JSON.stringify({
        quotes: "auto",
        jsxQuotes: "auto",
        htmlQuotes: "auto",
        autoQuoteMode: "project-majority",
        overrides: [
          {
            files: ["legacy/**"],
            options: { quotes: "double" }
          }
        ]
      }),
      "utf8"
    );

    // src uses single JS strings & double JSX attributes
    writeFileSync(
      join(root, "src", "a.tsx"),
      `import x from './x';\nconst a = '1';\nconst b = '2';\nexport const C = <div className="c" />;`,
      "utf8"
    );
    writeFileSync(
      join(root, "src", "b.ts"),
      `import y from './y';\nexport const v = '3';`,
      "utf8"
    );
    // legacy has many double strings, but overrides force quotes: "double" so it MUST be excluded
    writeFileSync(
      join(root, "legacy", "old.ts"),
      `const l1 = "a";\nconst l2 = "b";\nconst l3 = "c";\nconst l4 = "d";\nconst l5 = "e";`,
      "utf8"
    );
    // ignored has many double strings, MUST be ignored
    writeFileSync(
      join(root, "ignored", "gen.ts"),
      `const g1 = "a";\nconst g2 = "b";\nconst g3 = "c";\nconst g4 = "d";`,
      "utf8"
    );
    writeFileSync(join(root, "src", "index.html"), `<div class='x'></div><span id='y'></span>`, "utf8");

    const scanner = new ProjectQuoteScanner();
    const configLoader = new ConfigLoader();
    const ignoreResolver = new IgnoreResolver();

    const hints = await scanner.resolveProjectMajority({
      projectRoot: root,
      configLoader,
      ignoreResolver
    });

    expect(hints.jsImports).toBe("single");
    expect(hints.jsStrings).toBe("single");
    expect(hints.jsxAttributes).toBe("double");
    expect(hints.htmlAttributes).toBe("single");

    // Invalidation picks up modified files cleanly
    writeFileSync(join(root, "src", "index.html"), `<div class="x"></div><span id="y"></span><p title="z"></p>`, "utf8");
    scanner.invalidate();
    const updated = await scanner.resolveProjectMajority({
      projectRoot: root,
      configLoader,
      ignoreResolver
    });
    expect(updated.htmlAttributes).toBe("double");
  });
});

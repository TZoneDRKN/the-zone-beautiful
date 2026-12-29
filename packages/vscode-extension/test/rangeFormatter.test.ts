import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  applyLineEdits,
  ConfigLoader,
  FormatterRegistry,
  IgnoreResolver
} from "@the-zone-beautiful/core";
import { jsLanguagePlugin } from "@the-zone-beautiful/lang-js";
import { webLanguagePlugins } from "@the-zone-beautiful/lang-web";
import { jsonLanguagePlugins } from "@the-zone-beautiful/lang-json";
import { provideRangeEdits } from "../src/providers/rangeFormatter.js";
import type { VsCodeConfigLike } from "../src/settings.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "tzb-ext-rangefmt-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function createRegistry(): FormatterRegistry {
  const r = new FormatterRegistry();
  r.register(jsLanguagePlugin);
  for (const p of webLanguagePlugins) {
    r.register(p);
  }
  return r;
}

function makeConfig(values: Record<string, unknown> = {}): VsCodeConfigLike {
  return {
    get<T>(section: string, def?: T): T | undefined {
      return section in values ? (values[section] as T) : def;
    }
  };
}

describe("VS Code DocumentRangeFormattingEditProvider core adapter", () => {
  it.each([
    ["typescript", "function demo(){\n    return `line1\nline2`;\n}", "function", "}", "return `line1\nline2`;"],
    ["typescript", "function demo() {\n    const msg=`line1\nline2`;\n}", "const", "`;", "    const msg = `line1\nline2`;"],
    ["typescript", "function demo() {\n    const msg={text:`line1\nline2`};\n}", "{text", "`}", "text: `line1\nline2`"],
    ["html", "<div>\n    <script>\n    const msg=`line1\nline2`;\n    </script>\n</div>", "const", "`;", "        const msg = `line1\nline2`;"]
  ] as const)("keeps template content verbatim when formatting %s selections", async (languageId, source, start, end, expected) => {
    const dir = makeTempDir();
    const startOffset = source.indexOf(start);
    const endOffset = source.indexOf(end, startOffset) + end.length;
    const edits = await provideRangeEdits(
      {
        uriScheme: "file",
        filePath: join(dir, languageId === "html" ? "page.html" : "demo.ts"),
        workspaceFolderFsPath: dir,
        languageId,
        text: source
      },
      { startOffset, endOffset },
      {
        registry: createRegistry(),
        configLoader: new ConfigLoader(),
        ignoreResolver: new IgnoreResolver(),
        workspaceConfig: makeConfig({ enable: true })
      }
    );
    expect(edits.length).toBeGreaterThan(0);
    expect(applyLineEdits(source, edits)).toContain(expected);
  });

  it.each([
    [
      "json",
      "data.json",
      '{\n    "keep":{"a":1},\n    "edit": {"b":2,"c":[3]}\n}\n',
      '"b"',
      '{\n    "keep":{"a":1},\n    "edit": { "b": 2, "c": [3] }\n}\n'
    ],
    [
      "jsonc",
      "tsconfig.json",
      '{\n"x": {\n// why\n"y":1\n},\n"keep":[1,2]\n}\n',
      '"y"',
      '{\n"x": {\n    // why\n    "y": 1\n},\n"keep":[1,2]\n}\n'
    ],
    ["json", "root.json", '{"a":1}\n', '"a"', '{ "a": 1 }\n']
  ] as const)("formats the smallest %s object or array around a selection in %s", async (languageId, name, source, select, expected) => {
    const dir = makeTempDir();
    const registry = createRegistry();
    for (const plugin of jsonLanguagePlugins) {
      registry.register(plugin);
    }
    const startOffset = source.indexOf(select);
    const edits = await provideRangeEdits(
      { uriScheme: "file", filePath: join(dir, name), workspaceFolderFsPath: dir, languageId, text: source },
      { startOffset, endOffset: startOffset + select.length },
      {
        registry,
        configLoader: new ConfigLoader(),
        ignoreResolver: new IgnoreResolver(),
        workspaceConfig: makeConfig({ enable: true })
      }
    );
    expect(applyLineEdits(source, edits)).toBe(expected);
  });

  it.each([
    [
      "typescript",
      "a.ts",
      "function f() {\n  const a={\nx:1};\n}\n",
      "x:1",
      "function f() {\n  const a={\n      x: 1,\n  };\n}\n"
    ],
    ["css", "a.css", "a {\n  b {\ncolor:red; }\n}\n", "color", "a {\n  b {\n      color: red;\n  }\n}\n"],
    [
      "json",
      "a.json",
      '{\n    "list": [\n  {"a":1,\n"b":2}\n    ]\n}\n',
      '"a"',
      '{\n    "list": [\n  {\n      "a": 1,\n      "b": 2\n  }\n    ]\n}\n'
    ],
    [
      "html",
      "a.html",
      "<div>\n  <ul><li>a</li>\n<li>b</li></ul>\n</div>\n",
      "a</li>\n<li>b",
      "<div>\n  <ul>\n      <li>a</li>\n      <li>b</li>\n  </ul>\n</div>\n"
    ],
    [
      "html",
      "b.html",
      "<div>\n  <script\n      defer>\nconst a={x:1};\n  </script>\n</div>\n",
      "x:1",
      "<div>\n  <script\n      defer>\n      const a = { x: 1 };\n  </script>\n</div>\n"
    ],
    [
      "html",
      "c.html",
      "<body>\n  <div>\n<script>\nif (a) {\nb();\n}\n</script>\n<style>\n.a {\ncolor: red;\n}\n</style>\n  </div>\n</body>\n",
      "</script>\n<style>",
      "<body>\n  <div>\n      <script>\n          if (a) {\n              b();\n          }\n      </script>\n      <style>\n          .a {\n              color: red;\n          }\n      </style>\n  </div>\n</body>\n"
    ],
    ["json", "t.json", '{\n\t"k": [\n\t{"a":1,\n"b":2}]\n}\n', '"a"', '{\n\t"k": [\n\t{\n\t    "a": 1,\n\t    "b": 2\n\t}]\n}\n']
  ] as const)("aligns a formatted %s block with the line it starts on (%s)", async (languageId, name, source, select, expected) => {
    const dir = makeTempDir();
    const registry = createRegistry();
    for (const plugin of jsonLanguagePlugins) {
      registry.register(plugin);
    }
    const startOffset = source.indexOf(select);
    const edits = await provideRangeEdits(
      { uriScheme: "file", filePath: join(dir, name), workspaceFolderFsPath: dir, languageId, text: source },
      { startOffset, endOffset: startOffset + select.length },
      {
        registry,
        configLoader: new ConfigLoader(),
        ignoreResolver: new IgnoreResolver(),
        workspaceConfig: makeConfig({ enable: true })
      }
    );
    expect(applyLineEdits(source, edits)).toBe(expected);
  });

  it("initializes the plugin before parsing and fits an expression selection within printWidth", async () => {
    const dir = makeTempDir();
    const source = 'const a = {first:1,second:"hello"};';
    const registry = new FormatterRegistry();
    let initialized = false;
    registry.register({
      ...jsLanguagePlugin,
      async init() { initialized = true; },
      parse(input, ctx) {
        expect(initialized).toBe(true);
        return jsLanguagePlugin.parse(input, ctx);
      }
    });
    const edits = await provideRangeEdits(
      {
        uriScheme: "file",
        filePath: join(dir, "demo.ts"),
        workspaceFolderFsPath: dir,
        languageId: "typescript",
        text: source
      },
      { startOffset: source.indexOf("{"), endOffset: source.indexOf("}") + 1 },
      {
        registry,
        configLoader: new ConfigLoader(),
        ignoreResolver: new IgnoreResolver(),
        workspaceConfig: makeConfig({ enable: true, printWidth: 40 })
      }
    );
    expect(applyLineEdits(source, edits)).toBe('const a = { first: 1, second: "hello" };');
  });

  it("snaps partial JS statement selection, handles isExpressionOnly ({ a: 1 }), and re-indents lines 2..N", async () => {
    const dir = makeTempDir();
    const source = [
      "function demo() {",
      "    const obj = {a:1,b:2};",
      "    const untouched=42;",
      "}",
      ""
    ].join("\n");

    const startOffset = source.indexOf("{a:1");
    const endOffset = startOffset + 4;

    const edits = await provideRangeEdits(
      {
        uriScheme: "file",
        filePath: join(dir, "demo.ts"),
        workspaceFolderFsPath: dir,
        languageId: "typescript",
        text: source
      },
      { startOffset, endOffset },
      {
        registry: createRegistry(),
        configLoader: new ConfigLoader(),
        ignoreResolver: new IgnoreResolver(),
        workspaceConfig: makeConfig({ enable: true })
      }
    );

    expect(edits.length).toBeGreaterThan(0);
    const applied = applyLineEdits(source, edits);
    expect(applied).toContain("const obj = { a: 1, b: 2 };");
    expect(applied).toContain("const untouched=42;");
  });

  it("formats embedded HTML <script> selection without corrupting surrounding HTML", async () => {
    const dir = makeTempDir();
    const source = [
      "<div>",
      "    <p>untouched=1</p>",
      "    <script>",
      "    const a=1+2",
      "    </script>",
      "</div>",
      ""
    ].join("\n");

    const startOffset = source.indexOf("a=1");
    const endOffset = startOffset + 3;

    const edits = await provideRangeEdits(
      {
        uriScheme: "file",
        filePath: join(dir, "page.html"),
        workspaceFolderFsPath: dir,
        languageId: "html",
        text: source
      },
      { startOffset, endOffset },
      {
        registry: createRegistry(),
        configLoader: new ConfigLoader(),
        ignoreResolver: new IgnoreResolver(),
        workspaceConfig: makeConfig({ enable: true })
      }
    );

    expect(edits.length).toBeGreaterThan(0);
    const applied = applyLineEdits(source, edits);
    expect(applied).toContain("const a = 1 + 2;");
    expect(applied).toContain("<p>untouched=1</p>");
  });

  it("updates quoteTracker, clears diagnostics status, and avoids stripping outer parens on isExpressionOnly", async () => {
    const dir = makeTempDir();
    const source = [
      "function demo() {",
      "    const obj = {a:1,b:2};",
      "}",
      ""
    ].join("\n");
    const startOffset = source.indexOf("{a:1");
    const endOffset = startOffset + 4;

    let cleared = 0;
    let updatedSource = "";
    const edits = await provideRangeEdits(
      {
        uriScheme: "file",
        documentUri: "file:///demo.ts",
        filePath: join(dir, "demo.ts"),
        workspaceFolderFsPath: dir,
        languageId: "typescript",
        text: source
      },
      { startOffset, endOffset },
      {
        registry: createRegistry(),
        configLoader: new ConfigLoader(),
        ignoreResolver: new IgnoreResolver(),
        workspaceConfig: makeConfig({ enable: true }),
        diagnostics: {
          logDebug() {},
          logInfo() {},
          logWarning() {},
          showError() {},
          clearStatus() {
            cleared++;
          }
        },
        quoteTracker: {
          async resolveAutoQuoteHints() {
            return undefined;
          },
          updateSnapshotAfterFormat(_uri, _lang, formatted) {
            updatedSource = formatted;
          }
        } as never
      }
    );

    expect(edits.length).toBeGreaterThan(0);
    expect(cleared).toBe(1);
    expect(updatedSource).toContain("const obj = { a: 1, b: 2 };");
  });

  it("formats statements inside class methods and snaps return statements cleanly without failing", async () => {
    const dir = makeTempDir();
    const source = [
      "class Demo {",
      "    run(x: number) {",
      "        const a={k:1,m:2}",
      "        return a.k+x",
      "    }",
      "}",
      ""
    ].join("\n");
    const stmtOff = source.indexOf("const a=");
    const edits = await provideRangeEdits(
      {
        uriScheme: "file",
        filePath: join(dir, "cls.ts"),
        workspaceFolderFsPath: dir,
        languageId: "typescript",
        text: source
      },
      { startOffset: stmtOff, endOffset: stmtOff + 8 },
      {
        registry: createRegistry(),
        configLoader: new ConfigLoader(),
        ignoreResolver: new IgnoreResolver(),
        workspaceConfig: makeConfig({ enable: true })
      }
    );
    expect(edits.length).toBeGreaterThan(0);
    const applied = applyLineEdits(source, edits);
    expect(applied).toContain("const a = { k: 1, m: 2 };");
    expect(applied).toContain("return a.k+x");

    const retOff = source.indexOf("return a.k+x");
    const retEdits = await provideRangeEdits(
      {
        uriScheme: "file",
        filePath: join(dir, "cls.ts"),
        workspaceFolderFsPath: dir,
        languageId: "typescript",
        text: source
      },
      { startOffset: retOff, endOffset: retOff + 6 },
      {
        registry: createRegistry(),
        configLoader: new ConfigLoader(),
        ignoreResolver: new IgnoreResolver(),
        workspaceConfig: makeConfig({ enable: true })
      }
    );
    expect(retEdits.length).toBeGreaterThan(0);
    expect(applyLineEdits(source, retEdits)).toContain("return a.k + x;");
  });
});

describe("Format Selection with sortImports enabled", () => {
  it("never reorders code, not even the names inside an import", async () => {
    const source = 'import {b,a} from "m";\n';
    const dir = makeTempDir();
    const edits = await provideRangeEdits(
      {
        uriScheme: "file",
        filePath: join(dir, "demo.ts"),
        workspaceFolderFsPath: dir,
        languageId: "typescript",
        text: source
      },
      { startOffset: 0, endOffset: source.length - 1 },
      {
        registry: createRegistry(),
        configLoader: new ConfigLoader(),
        ignoreResolver: new IgnoreResolver(),
        workspaceConfig: makeConfig({ enable: true, sortImports: true })
      }
    );
    expect(applyLineEdits(source, edits)).toBe('import { b, a } from "m";\n');
  });
});

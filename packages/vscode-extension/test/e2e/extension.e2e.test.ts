import * as assert from "node:assert";
import * as fs from "node:fs";
import * as path from "node:path";
import * as vscode from "vscode";

function build500LineSource(): string {
  const lines: string[] = [];
  for (let i = 0; i < 500; i++) {
    lines.push(i === 100 || i === 400 ? `const v${i}=${i}` : `const v${i} = ${i};`);
  }
  return `${lines.join("\n")}\n`;
}

async function formatAndAssertIdempotent(
  filePath: string,
  content: string,
  expectedLanguageIds?: readonly string[]
): Promise<vscode.TextDocument> {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, "utf8");
  const doc = await vscode.workspace.openTextDocument(filePath);
  if (expectedLanguageIds && expectedLanguageIds.length > 0) {
    assert.ok(
      expectedLanguageIds.includes(doc.languageId),
      `Expected languageId in ${JSON.stringify(expectedLanguageIds)} for ${filePath}, got ${doc.languageId}`
    );
  }
  await vscode.window.showTextDocument(doc);
  await vscode.commands.executeCommand("editor.action.formatDocument");
  const afterFirst = doc.getText();
  await vscode.commands.executeCommand("editor.action.formatDocument");
  const afterSecond = doc.getText();
  assert.strictEqual(
    afterSecond,
    afterFirst,
    `Expected formatting to be idempotent for ${filePath}\n--- Pass 1 ---\n${afterFirst}\n--- Pass 2 ---\n${afterSecond}`
  );
  return doc;
}

export function run(): Promise<void> {
  return new Promise((resolveRun, rejectRun) => {
    const suite = (async () => {
      const workspaceFolder = vscode.workspace.workspaceFolders?.[0];
      assert.ok(workspaceFolder, "Expected workspace folder in Extension Host test");
      const rootDir = workspaceFolder.uri.fsPath;

      const ext = vscode.extensions.getExtension("TZoneDRKN.the-zone-beautiful");
      assert.ok(ext, "Expected TZoneDRKN.the-zone-beautiful extension to be installed");
      await ext.activate();

      // 0. A freshly opened window can ignore or drop the first format commands, so wait until one is applied.
      const warmUpPath = path.join(rootDir, "warmup.ts");
      fs.writeFileSync(warmUpPath, "const a=1\n", "utf8");
      const warmUpDoc = await vscode.workspace.openTextDocument(warmUpPath);
      await vscode.window.showTextDocument(warmUpDoc);
      for (let attempt = 0; attempt < 40 && warmUpDoc.getText() === "const a=1\n"; attempt++) {
        await vscode.window.showTextDocument(warmUpDoc);
        await vscode.commands.executeCommand("workbench.action.focusActiveEditorGroup");
        await vscode.commands.executeCommand("editor.action.formatDocument");
        await new Promise((resolveDelay) => setTimeout(resolveDelay, 250));
      }
      assert.strictEqual(warmUpDoc.getText(), "const a = 1;\n", "Expected the editor to apply a format command");

      // 1. Motivating JSX preservation via VS Code editor.action.formatDocument
      const jsxPath = path.join(rootDir, "sample.jsx");
      const jsxDoc = await formatAndAssertIdempotent(
        jsxPath,
        "export function Box(props) {\nreturn <div className={styles.wrapper}>\n{props.children}\n</div>;\n}\n",
        ["javascriptreact"]
      );
      assert.ok(
        jsxDoc.getText().includes("\n        <div className={styles.wrapper}>\n"),
        "Expected manual line breaks in JSX element to be preserved"
      );

      // 2. Minimal diff edits on 500-line file with 2 dirty lines
      const bigPath = path.join(rootDir, "big.ts");
      fs.writeFileSync(bigPath, build500LineSource(), "utf8");
      const bigDoc = await vscode.workspace.openTextDocument(bigPath);
      await vscode.window.showTextDocument(bigDoc);
      const observedChanges: vscode.TextDocumentContentChangeEvent[] = [];
      const sub = vscode.workspace.onDidChangeTextDocument((e) => {
        if (e.document.uri.toString() === bigDoc.uri.toString()) {
          observedChanges.push(...e.contentChanges);
        }
      });
      try {
        await vscode.commands.executeCommand("editor.action.formatDocument");
      } finally {
        sub.dispose();
      }
      const touchedLines = [...new Set(observedChanges.map((c) => c.range.start.line))].sort(
        (a, b) => a - b
      );
      assert.deepStrictEqual(
        touchedLines,
        [100, 400],
        `Expected only lines 100 and 400 edited on 500-line TS file, got ${JSON.stringify(touchedLines)}`
      );
      assert.strictEqual(bigDoc.lineAt(100).text.trim(), "const v100 = 100;");
      assert.strictEqual(bigDoc.lineAt(400).text.trim(), "const v400 = 400;");

      // 3. .tzonebeautifulignore honors workspace ignore file
      const ignoredPath = path.join(rootDir, "ignored.ts");
      fs.writeFileSync(ignoredPath, "const x=1\n", "utf8");
      const ignoredDoc = await vscode.workspace.openTextDocument(ignoredPath);
      await vscode.window.showTextDocument(ignoredDoc);
      await vscode.commands.executeCommand("editor.action.formatDocument");
      assert.strictEqual(ignoredDoc.getText(), "const x=1\n", "Expected ignored file to remain untouched");

      // 4. Range formatting via editor.action.formatSelection
      const rangePath = path.join(rootDir, "range.ts");
      fs.writeFileSync(
        rangePath,
        "function f() {\n    const a={x:1,y:2};\n    const keep=3;\n}\n",
        "utf8"
      );
      const rangeDoc = await vscode.workspace.openTextDocument(rangePath);
      const rangeEditor = await vscode.window.showTextDocument(rangeDoc);
      rangeEditor.selection = new vscode.Selection(1, 6, 1, 12);
      await vscode.commands.executeCommand("editor.action.formatSelection");
      assert.ok(rangeDoc.getText().includes("const a = { x: 1, y: 2 };"), "Expected selected statement formatted");
      assert.ok(rangeDoc.getText().includes("const keep=3;"), "Expected unselected statement untouched");

      // 4b. The config file explains an option on hover and each value on completion
      const helpDir = path.join(rootDir, "help");
      fs.mkdirSync(helpDir, { recursive: true });
      const helpPath = path.join(helpDir, ".tzonebeautiful.json");
      fs.writeFileSync(helpPath, '{\n    "quotes": "double"\n}\n', "utf8");
      const helpDoc = await vscode.workspace.openTextDocument(helpPath);
      await vscode.window.showTextDocument(helpDoc);
      let hoverText = "";
      // The schema loads asynchronously after the file opens.
      for (let attempt = 0; attempt < 50 && !hoverText.includes("Quotes used in"); attempt++) {
        await new Promise((resolveDelay) => setTimeout(resolveDelay, 200));
        const hovers = await vscode.commands.executeCommand<vscode.Hover[]>(
          "vscode.executeHoverProvider",
          helpDoc.uri,
          new vscode.Position(1, 6)
        );
        hoverText = hovers.flatMap((h) => h.contents.map((c) => (typeof c === "string" ? c : c.value))).join(" ");
      }
      assert.ok(hoverText.includes("Quotes used in"), `Expected the option explained on hover, got: ${hoverText}`);
      const completions = await vscode.commands.executeCommand<vscode.CompletionList>(
        "vscode.executeCompletionItemProvider",
        helpDoc.uri,
        new vscode.Position(1, 15)
      );
      const single = completions.items.find((item) => item.label === '"single"');
      const singleHelp = typeof single?.documentation === "string" ? single.documentation : single?.documentation?.value;
      assert.ok(singleHelp?.includes("Single quotes"), `Expected the value explained on completion, got: ${singleHelp}`);

      // 5. Languages & module extensions (.mjs, .cjs, .js, .jsx, .ts, .mts, .cts, .d.ts, .tsx, .html, .htm, .css, .scss, .sass)
      const langSuiteDir = path.join(rootDir, "langs");

      // 5a. ESM (.mjs): top-level await, import attributes, import.meta
      const mjsDoc = await formatAndAssertIdempotent(
        path.join(langSuiteDir, "mod.mjs"),
        'import data from "./cfg.json" with { type: \'json\' };\nconst res = await fetch(import.meta.url);\nexport default { data, res };\n',
        ["javascript"]
      );
      assert.ok(mjsDoc.getText().includes('with { type: "json" }'));

      // 5b. CommonJS (.cjs): top-level return & require/module.exports
      const cjsDoc = await formatAndAssertIdempotent(
        path.join(langSuiteDir, "mod.cjs"),
        'const fs=require("node:fs");\nif(!fs) return;\nmodule.exports={fs}\n',
        ["javascript"]
      );
      assert.ok(cjsDoc.getText().includes('const fs = require("node:fs");'));
      assert.ok(cjsDoc.getText().includes("return;"));

      // 5c. JS (.js): sparse arrays, unary double minus, method chain comments, EOF trailing blank lines
      const jsDoc = await formatAndAssertIdempotent(
        path.join(langSuiteDir, "app.js"),
        "const arr = [1, , 3];\nconst neg = -(-a);\nconst out = items\n  // filter\n  .filter((x) => x > 0) // keep\n  .map((x) => x * 2);\n\n\n",
        ["javascript"]
      );
      assert.strictEqual(
        jsDoc.getText(),
        "const arr = [1, , 3];\nconst neg = -(-a);\nconst out = items\n    // filter\n    .filter((x) => x > 0) // keep\n    .map((x) => x * 2);\n"
      );

      // 5d. JSX (.jsx): fragments, HTML entities, JSX comments
      const jsxRichDoc = await formatAndAssertIdempotent(
        path.join(langSuiteDir, "rich.jsx"),
        'export const Card = () => (<><span className=\'a\'>&lt;hi&gt; &amp; &nbsp;</span>{\n  x // comment\n}</>);\n',
        ["javascriptreact"]
      );
      assert.ok(jsxRichDoc.getText().includes("&lt;hi&gt; &amp; &nbsp;"));
      assert.ok(jsxRichDoc.getText().includes("x // comment"));

      // 5e. TypeScript (.ts, .mts, .cts, .d.ts)
      const tsDoc = await formatAndAssertIdempotent(
        path.join(langSuiteDir, "modern.ts"),
        'function id<const T>(x: T): T { return x }\nconst cfg = {a:1} satisfies Record<string,number>\nfunction greet({name}: {name: string}, [x]: number[]) {\n  using r = acquire()\n}\n',
        ["typescript"]
      );
      assert.ok(tsDoc.getText().includes("function id<const T>(x: T): T"));
      assert.ok(tsDoc.getText().includes("satisfies Record<string, number>;"));
      assert.ok(tsDoc.getText().includes("{ name }: { name: string; }, [x]: number[]"));

      const mtsDoc = await formatAndAssertIdempotent(
        path.join(langSuiteDir, "mod.mts"),
        "const x: number = await Promise.resolve(1);\nexport { x };\n",
        ["typescript"]
      );
      assert.ok(mtsDoc.getText().includes("await Promise.resolve(1);"));

      const ctsDoc = await formatAndAssertIdempotent(
        path.join(langSuiteDir, "mod.cts"),
        'import fs = require("node:fs");\nexport = {fs};\n',
        ["typescript"]
      );
      assert.ok(ctsDoc.getText().includes("export = { fs };"));

      const dtsDoc = await formatAndAssertIdempotent(
        path.join(langSuiteDir, "types.d.ts"),
        'declare module "foo";\ndeclare function* gen(): Generator<number>;\nnamespace A.B.C { export type X = number; }\n',
        ["typescript"]
      );
      assert.ok(dtsDoc.getText().includes('declare module "foo";'));
      assert.ok(dtsDoc.getText().includes("declare function* gen(): Generator<number>;"));
      assert.ok(dtsDoc.getText().includes("namespace A.B.C {"));

      // 5f. TSX (.tsx) generic arrow <T,>
      const tsxGenDoc = await formatAndAssertIdempotent(
        path.join(langSuiteDir, "gen.tsx"),
        "export const id = <T,>(x: T): T => x;\n",
        ["typescriptreact"]
      );
      assert.ok(tsxGenDoc.getText().includes("<T,>(x: T)"));

      // 5g. HTML (.html & .htm) with embedded module script, TS script, multiline template, SCSS style, SVG, inline <p>, and partial fallback
      const htmlDoc = await formatAndAssertIdempotent(
        path.join(langSuiteDir, "page.html"),
        [
          "<!DOCTYPE html>",
          '<html lang="en">',
          "<head>",
          '  <style lang="scss">',
          "  $c: #09f; .btn { color: $c; &:hover { opacity: 0.9 } }",
          "  </style>",
          "</head>",
          "<body>",
          '  <p>',
          '    Click <a href="/x">here</a>!',
          "  </p>",
          '  <svg viewBox="0 0 24 24"><path d="M0 0" /></svg>',
          '  <script type="module">',
          "  const msg = `line1",
          "line2`;",
          "  const v = await Promise.resolve(1)",
          "  </script>",
          '  <script lang="ts">interface User { id: number }</script>',
          "</body>",
          "</html>",
          ""
        ].join("\n"),
        ["html"]
      );
      const htmlText = htmlDoc.getText();
      assert.ok(htmlText.includes("const msg = `line1\nline2`;"));
      assert.ok(htmlText.includes('Click <a href="/x">here</a>!'));
      assert.ok(htmlText.includes("opacity: 0.9;"));

      const htmDoc = await formatAndAssertIdempotent(
        path.join(langSuiteDir, "frag.htm"),
        "<div>\n<p>hi</p>\n<script>const x = {{ bad }};</script>\n</div>\n",
        ["html"]
      );
      assert.ok(htmDoc.getText().includes("    <p>hi</p>"));
      assert.ok(htmDoc.getText().includes("const x = {{ bad }};"));

      // 5h. CSS (.css)
      const cssDoc = await formatAndAssertIdempotent(
        path.join(langSuiteDir, "styles.css"),
        [
          "@layer base {",
          "  .a /* before */ { z-index: +1; width: calc(+10px + 20px); }",
          "}",
          ":root { --api: https://example.com; }",
          ".outer {",
          "    /* tzone-ignore */",
          "    .inner {",
          "        color:   red;",
          "    }",
          "}",
          ""
        ].join("\n"),
        ["css"]
      );
      assert.ok(cssDoc.getText().includes("z-index: +1;"));
      assert.ok(cssDoc.getText().includes("/* before */"));
      assert.ok(cssDoc.getText().includes("--api: https://example.com;"));
      assert.ok(cssDoc.getText().includes("color:   red;"));

      // 5i. SCSS (.scss)
      const scssDoc = await formatAndAssertIdempotent(
        path.join(langSuiteDir, "theme.scss"),
        [
          "/// @param $w",
          "@mixin box($w) { width: $w; @content; }",
          ".a, // first",
          ".b { color: red !important // note",
          "; }",
          '$m: ("primary": #fff);',
          "@include box(10px) { height: 20px; }",
          ""
        ].join("\n"),
        ["scss"]
      );
      assert.ok(scssDoc.getText().includes("/// @param $w"));
      assert.ok(scssDoc.getText().includes('$m: ("primary": #fff);'));

      // Indented Sass (.sass), a language the extension itself registers
      const sassDoc = await formatAndAssertIdempotent(
        path.join(langSuiteDir, "theme.sass"),
        ".a\n      color:   red\n      .b\n            c : d\n",
        ["sass"]
      );
      assert.strictEqual(sassDoc.getText(), ".a\n    color: red\n    .b\n        c: d\n");

      // Python, read by the bundled WASM parser
      const pythonDoc = await formatAndAssertIdempotent(
        path.join(langSuiteDir, "app.py"),
        "def f( a ):\n  return(a)\n",
        ["python"]
      );
      assert.strictEqual(pythonDoc.getText(), "def f(a):\n    return (a)\n");

      // 5j. JSON (.json) and JSONC, including a .json file VS Code treats as JSONC
      const jsonDoc = await formatAndAssertIdempotent(
        path.join(langSuiteDir, "data.json"),
        '{"name":"x","list":[1,2]}\n',
        ["json"]
      );
      assert.strictEqual(jsonDoc.getText(), '{ "name": "x", "list": [1, 2] }\n');

      const tsconfigDoc = await formatAndAssertIdempotent(
        path.join(langSuiteDir, "tsconfig.json"),
        '{\n// keep\n"strict":true\n}\n',
        ["json", "jsonc"]
      );
      assert.strictEqual(tsconfigDoc.getText(), '{\n    // keep\n    "strict": true\n}\n');

      const jsoncFileDoc = await formatAndAssertIdempotent(
        path.join(langSuiteDir, "notes.jsonc"),
        '{\n"a":1 // one\n, // two\n"b":2\n}\n',
        ["jsonc"]
      );
      assert.ok(jsoncFileDoc.getText().includes('"a": 1, // one\n    // two\n'));

      // 6. Range formatting across TS class method, HTML <script> & <template>, CSS, and SCSS
      const rangeSuiteDir = path.join(rootDir, "ranges");
      fs.mkdirSync(rangeSuiteDir, { recursive: true });

      const clsRangePath = path.join(rangeSuiteDir, "cls.ts");
      fs.writeFileSync(
        clsRangePath,
        "class Widget {\n    run() {\n        const a={x:1,y:2}\n        const b={z:3}\n    }\n}\n",
        "utf8"
      );
      const clsDoc = await vscode.workspace.openTextDocument(clsRangePath);
      const clsEd = await vscode.window.showTextDocument(clsDoc);
      clsEd.selection = new vscode.Selection(2, 14, 2, 20);
      await vscode.commands.executeCommand("editor.action.formatSelection");
      assert.ok(clsDoc.getText().includes("const a = { x: 1, y: 2 };"));
      assert.ok(clsDoc.getText().includes("const b={z:3}"));

      const htmlRangePath = path.join(rangeSuiteDir, "embed.html");
      fs.writeFileSync(
        htmlRangePath,
        "<div>\n    <p>keep=1</p>\n    <script>\n    const a=1+2\n    </script>\n</div>\n",
        "utf8"
      );
      const htmlRangeDoc = await vscode.workspace.openTextDocument(htmlRangePath);
      const htmlRangeEd = await vscode.window.showTextDocument(htmlRangeDoc);
      htmlRangeEd.selection = new vscode.Selection(3, 4, 3, 15);
      await vscode.commands.executeCommand("editor.action.formatSelection");
      assert.ok(htmlRangeDoc.getText().includes("const a = 1 + 2;"));
      assert.ok(htmlRangeDoc.getText().includes("<p>keep=1</p>"));

      const cssRangePath = path.join(rangeSuiteDir, "sub.css");
      fs.writeFileSync(cssRangePath, ".keep{color:red}\n.edit{margin:0;padding:0}\n", "utf8");
      const cssRangeDoc = await vscode.workspace.openTextDocument(cssRangePath);
      const cssRangeEd = await vscode.window.showTextDocument(cssRangeDoc);
      cssRangeEd.selection = new vscode.Selection(1, 6, 1, 14);
      await vscode.commands.executeCommand("editor.action.formatSelection");
      assert.ok(cssRangeDoc.getText().includes(".keep{color:red}"));
      assert.ok(cssRangeDoc.getText().includes(".edit {\n    margin: 0;\n    padding: 0;\n}"));

      const jsonRangePath = path.join(rangeSuiteDir, "sel.json");
      fs.writeFileSync(jsonRangePath, '{\n    "keep":{"a":1},\n    "edit": {"b":2}\n}\n', "utf8");
      const jsonRangeDoc = await vscode.workspace.openTextDocument(jsonRangePath);
      const jsonRangeEd = await vscode.window.showTextDocument(jsonRangeDoc);
      jsonRangeEd.selection = new vscode.Selection(2, 13, 2, 16);
      await vscode.commands.executeCommand("editor.action.formatSelection");
      assert.strictEqual(jsonRangeDoc.getText(), '{\n    "keep":{"a":1},\n    "edit": { "b": 2 }\n}\n');

      // 7. Fail-closed broken syntax across TS, HTML, CSS, SCSS
      const brokenDir = path.join(rootDir, "broken");
      fs.mkdirSync(brokenDir, { recursive: true });
      for (const [name, src] of [
        ["bad.ts", "const x = ;\n"],
        ["bad.html", "<div><span></div>\n"],
        ["stray.html", "<div>hi</div></div>\n"],
        ["bad.css", ".a { color: ; }\n"],
        ["bad.scss", ".a { color: red;\n"],
        ["bad.json", '{"a":1,}\n']
      ] as const) {
        const bp = path.join(brokenDir, name);
        fs.writeFileSync(bp, src, "utf8");
        const bDoc = await vscode.workspace.openTextDocument(bp);
        await vscode.window.showTextDocument(bDoc);
        await vscode.commands.executeCommand("editor.action.formatDocument");
        assert.strictEqual(bDoc.getText(), src, `Expected broken ${name} to fail closed untouched`);
      }

      // 8. Isolated .tzonebeautiful.jsonc (with UTF-8 BOM + comments + overrides) & .tzonebeautifulignore with ! negation
      const jsoncDir = path.join(rootDir, "jsonc-proj");
      fs.mkdirSync(path.join(jsoncDir, "sub"), { recursive: true });
      fs.writeFileSync(
        path.join(jsoncDir, ".tzonebeautiful.jsonc"),
        '\uFEFF{\n  // BOM + JSONC\n  "tabWidth": 2,\n  "quotes": "single",\n  "overrides": [\n    { "files": ["sub/*.ts"], "options": { "tabWidth": 6, "quotes": "double" } },\n  ],\n}\n',
        "utf8"
      );
      fs.writeFileSync(path.join(jsoncDir, ".tzonebeautifulignore"), "*.gen.ts\n!sub/keep.gen.ts\n", "utf8");

      const topJsoncDoc = await formatAndAssertIdempotent(
        path.join(jsoncDir, "index.ts"),
        'function f() {\nconst s = "hi"\n}\n'
      );
      assert.strictEqual(topJsoncDoc.getText(), "function f() {\n  const s = 'hi';\n}\n");

      const overriddenDoc = await formatAndAssertIdempotent(
        path.join(jsoncDir, "sub", "keep.gen.ts"),
        "function f() {\nconst s = 'hi'\n}\n"
      );
      assert.strictEqual(overriddenDoc.getText(), 'function f() {\n      const s = "hi";\n}\n');

      const ignoredGenPath = path.join(jsoncDir, "skip.gen.ts");
      fs.writeFileSync(ignoredGenPath, "const x=1\n", "utf8");
      const ignoredGenDoc = await vscode.workspace.openTextDocument(ignoredGenPath);
      await vscode.window.showTextDocument(ignoredGenDoc);
      await vscode.commands.executeCommand("editor.action.formatDocument");
      assert.strictEqual(ignoredGenDoc.getText(), "const x=1\n");

      // 9. Untitled buffer + extension commands (theZoneBeautiful.formatDocument, theZoneBeautiful.resetQuotePreferences)
      const untitledDoc = await vscode.workspace.openTextDocument({
        language: "typescript",
        content: "const   u=1\n"
      });
      await vscode.window.showTextDocument(untitledDoc);
      await vscode.commands.executeCommand("theZoneBeautiful.formatDocument");
      assert.strictEqual(untitledDoc.getText(), "const u = 1;\n");
      await vscode.commands.executeCommand("theZoneBeautiful.resetQuotePreferences");

      // 10. v0.2.0 smart JSX quotes + operatorPosition: start with local .tzonebeautiful.json at root
      const v02ConfigPath = path.join(rootDir, ".tzonebeautiful.json");
      fs.writeFileSync(
        v02ConfigPath,
        JSON.stringify({
          quotes: "single",
          jsxQuotes: "double",
          operatorPosition: "start"
        }),
        "utf8"
      );
      const v02Path = path.join(rootDir, "v02.tsx");
      fs.writeFileSync(
        v02Path,
        'const ok = a && b &&\n    c && d;\nexport const C = () => <div className=\'btn\' title=\'Say "hi"\' data-x={"str"} />;\n',
        "utf8"
      );
      const v02Doc = await vscode.workspace.openTextDocument(v02Path);
      await vscode.window.showTextDocument(v02Doc);
      await vscode.commands.executeCommand("editor.action.formatDocument");
      const v02Text = v02Doc.getText();
      assert.ok(v02Text.includes("const ok = a && b\n    && c && d;"), `Expected operatorPosition start, got:\n${v02Text}`);
      assert.ok(v02Text.includes('className="btn"'), "Expected jsxQuotes double on JSX attribute");
      assert.ok(v02Text.includes("title='Say \"hi\"'"), "Expected fewest-escapes preservation on JSX attribute");
      assert.ok(v02Text.includes("data-x={'str'}"), "Expected quotes single inside JSX expression container");
    })();

    suite.then(resolveRun, rejectRun);
  });
}

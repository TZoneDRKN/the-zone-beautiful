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

export function run(): Promise<void> {
  return new Promise((resolveRun, rejectRun) => {
    const suite = (async () => {
      const workspaceFolder = vscode.workspace.workspaceFolders?.[0];
      assert.ok(workspaceFolder, "Expected workspace folder in Extension Host test");
      const rootDir = workspaceFolder.uri.fsPath;

      const ext = vscode.extensions.getExtension("TZoneDRKN.the-zone-beautiful");
      assert.ok(ext, "Expected TZoneDRKN.the-zone-beautiful extension to be installed");
      await ext.activate();

      // 1. Motivating JSX preservation via VS Code editor.action.formatDocument
      const jsxPath = path.join(rootDir, "sample.jsx");
      fs.writeFileSync(
        jsxPath,
        "export function Box(props) {\nreturn <div className={styles.wrapper}>\n{props.children}\n</div>;\n}\n",
        "utf8"
      );
      const jsxDoc = await vscode.workspace.openTextDocument(jsxPath);
      await vscode.window.showTextDocument(jsxDoc);
      await vscode.commands.executeCommand("editor.action.formatDocument");
      const formattedJsx = jsxDoc.getText();
      assert.ok(
        formattedJsx.includes("<div className={styles.wrapper}>\n"),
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

      // 5. v0.2.0 smart JSX quotes + operatorPosition: start with local .tzonebeautiful.json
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

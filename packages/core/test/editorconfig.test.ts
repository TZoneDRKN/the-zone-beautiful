import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ConfigLoader } from "../src/config/loader.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "tzb-ec-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("EditorConfig fallback", () => {
  it("applies matching .editorconfig rules when no .tzonebeautiful.json exists", async () => {
    const root = makeTempDir();
    writeFileSync(
      join(root, ".editorconfig"),
      [
        "root = true",
        "",
        "[*]",
        "indent_style = space",
        "indent_size = 2",
        "end_of_line = lf",
        "max_line_length = 80",
        "trim_trailing_whitespace = true",
        "insert_final_newline = true",
        "",
        "[*.{ts,tsx}]",
        "indent_style = tab",
        "tab_width = 4",
        "indent_size = tab"
      ].join("\n"),
      "utf8"
    );

    const loader = new ConfigLoader();
    const jsRes = await loader.resolveConfig({
      filePath: join(root, "src", "index.js"),
      workspaceRoot: root
    });
    expect(jsRes.source).toBe("editorconfig");
    expect(jsRes.config.useTabs).toBe(false);
    expect(jsRes.config.tabWidth).toBe(2);
    expect(jsRes.config.endOfLine).toBe("lf");
    expect(jsRes.config.printWidth).toBe(80);

    const tsRes = await loader.resolveConfig({
      filePath: join(root, "src", "index.ts"),
      workspaceRoot: root
    });
    expect(tsRes.source).toBe("editorconfig");
    expect(tsRes.config.useTabs).toBe(true);
    expect(tsRes.config.tabWidth).toBe(4);
  });

  it("respects precedence: project config > editor setting > .editorconfig > defaults", async () => {
    const root = makeTempDir();
    const sub = join(root, "sub");
    mkdirSync(sub, { recursive: true });
    writeFileSync(join(root, ".editorconfig"), "root = true\n[*]\nindent_size = 2\nmax_line_length = 80\n", "utf8");

    const loader = new ConfigLoader();
    const withEditor = await loader.resolveConfig({
      filePath: join(sub, "app.ts"),
      workspaceRoot: root,
      editorFormatting: { tabWidth: 6 }
    });
    expect(withEditor.source).toBe("editor");
    expect(withEditor.config.tabWidth).toBe(6);
    expect(withEditor.config.printWidth).toBe(80);

    writeFileSync(join(sub, ".tzonebeautiful.json"), JSON.stringify({ tabWidth: 3 }), "utf8");
    loader.invalidateCache();
    const withProject = await loader.resolveConfig({
      filePath: join(sub, "app.ts"),
      workspaceRoot: root,
      editorFormatting: { tabWidth: 6 }
    });
    expect(withProject.source).toBe("project");
    expect(withProject.config.tabWidth).toBe(3);
    expect(withProject.config.printWidth).toBe(100);
  });

  it("stops walking upward at root = true", async () => {
    const outer = makeTempDir();
    const inner = join(outer, "inner");
    mkdirSync(inner, { recursive: true });
    writeFileSync(join(outer, ".editorconfig"), "[*]\nmax_line_length = 120\n", "utf8");
    writeFileSync(join(inner, ".editorconfig"), "root = true\n[*]\nindent_size = 2\n", "utf8");

    const loader = new ConfigLoader();
    const res = await loader.resolveConfig({
      filePath: join(inner, "file.js"),
      workspaceRoot: outer
    });
    expect(res.source).toBe("editorconfig");
    expect(res.config.tabWidth).toBe(2);
    expect(res.config.printWidth).toBe(100);
  });
});

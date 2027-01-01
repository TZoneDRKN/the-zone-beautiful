import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  applyDefaultFormatterSettings,
  createWorkspaceConfigFile,
  mergeScopedSectionValue,
  V1_FORMATTER_LANGUAGES
} from "../src/commands.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "tzb-ext-cmd-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("VS Code extension commands", () => {
  it("sets editor.defaultFormatter to TZoneDRKN.the-zone-beautiful for every supported language", async () => {
    const updates: Array<{ section: string; value: unknown; isGlobal: boolean }> = [];
    await applyDefaultFormatterSettings("workspace", async (section, value, isGlobal) => {
      updates.push({ section, value, isGlobal });
    });

    expect(V1_FORMATTER_LANGUAGES).toHaveLength(11);
    expect(V1_FORMATTER_LANGUAGES).toContain("json");
    expect(V1_FORMATTER_LANGUAGES).toContain("jsonc");
    expect(V1_FORMATTER_LANGUAGES).toContain("sass");
    for (const lang of V1_FORMATTER_LANGUAGES) {
      expect(updates).toContainEqual({
        section: `[${lang}]`,
        value: { "editor.defaultFormatter": "TZoneDRKN.the-zone-beautiful" },
        isGlobal: false
      });
    }

    updates.length = 0;
    await applyDefaultFormatterSettings("global", async (section, value, isGlobal) => {
      updates.push({ section, value, isGlobal });
    });
    expect(updates.every((u) => u.isGlobal === true)).toBe(true);
  });

  it("refuses overwriting existing .tzonebeautiful.json unless user confirms", async () => {
    const dir = makeTempDir();
    const res1 = await createWorkspaceConfigFile(dir, async () => false);
    expect(res1.written).toBe(true);
    expect(existsSync(join(dir, ".tzonebeautiful.json"))).toBe(true);

    writeFileSync(join(dir, ".tzonebeautiful.json"), '{"tabWidth": 2}\n', "utf8");
    const resRefused = await createWorkspaceConfigFile(dir, async () => false);
    expect(resRefused.written).toBe(false);
    expect(readFileSync(join(dir, ".tzonebeautiful.json"), "utf8")).toContain('"tabWidth": 2');

    const resConfirmed = await createWorkspaceConfigFile(dir, async () => true);
    expect(resConfirmed.written).toBe(true);
    expect(readFileSync(join(dir, ".tzonebeautiful.json"), "utf8")).toContain('"tabWidth": 4');
  });

  it("merges only workspaceValue or globalValue without leaking global user preferences into workspace settings", () => {
    const inspected = {
      globalValue: { "editor.tabSize": 2, "editor.insertSpaces": true },
      workspaceValue: { "editor.rulers": [100] }
    };
    const wsMerged = mergeScopedSectionValue(
      inspected,
      { "editor.defaultFormatter": "TZoneDRKN.the-zone-beautiful" },
      false
    );
    expect(wsMerged).toEqual({
      "editor.rulers": [100],
      "editor.defaultFormatter": "TZoneDRKN.the-zone-beautiful"
    });
    expect(wsMerged["editor.tabSize"]).toBeUndefined();

    const globalMerged = mergeScopedSectionValue(
      inspected,
      { "editor.defaultFormatter": "TZoneDRKN.the-zone-beautiful" },
      true
    );
    expect(globalMerged).toEqual({
      "editor.tabSize": 2,
      "editor.insertSpaces": true,
      "editor.defaultFormatter": "TZoneDRKN.the-zone-beautiful"
    });
  });

  it("overwrites existing .tzonebeautiful.jsonc in place instead of creating a second .json file", async () => {
    const dir = makeTempDir();
    const jsoncPath = join(dir, ".tzonebeautiful.jsonc");
    writeFileSync(jsoncPath, "// old\n{\n  \"tabWidth\": 2\n}\n", "utf8");

    const res = await createWorkspaceConfigFile(dir, async () => true);
    expect(res.written).toBe(true);
    expect(res.path).toBe(jsoncPath);
    expect(existsSync(join(dir, ".tzonebeautiful.json"))).toBe(false);
    expect(readFileSync(jsoncPath, "utf8")).toContain('"tabWidth": 4');
  });
});

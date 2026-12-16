import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ConfigLoader, IgnoreResolver } from "@the-zone-beautiful/core";
import {
  readEditorFormattingSettings,
  readOperationalSettings,
  resolveDocumentFormattingContext,
  type VsCodeConfigLike
} from "../src/settings.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "tzb-ext-settings-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function mockWorkspaceConfig(values: Record<string, unknown>): {
  cfg: VsCodeConfigLike;
  readKeys: string[];
} {
  const readKeys: string[] = [];
  const cfg: VsCodeConfigLike = {
    get<T>(section: string, defaultValue?: T): T | undefined {
      readKeys.push(section);
      if (section in values) {
        return values[section] as T;
      }
      return defaultValue;
    },
    inspect<T>(section: string) {
      readKeys.push(section);
      if (section in values) {
        return { workspaceValue: values[section] as T };
      }
      return undefined;
    }
  };
  return { cfg, readKeys };
}

describe("VS Code extension settings & operational config resolver", () => {
  it("resolves untitled: documents via VS Code settings (including nested lineBreaks) without filesystem lookup", async () => {
    const dir = makeTempDir();
    writeFileSync(join(dir, ".tzonebeautiful.json"), '{"tabWidth": 8}\n', "utf8");

    const { cfg, readKeys } = mockWorkspaceConfig({
      enable: true,
      debugLogs: true,
      tabWidth: 2,
      quotes: "single",
      htmlQuotes: "auto",
      autoQuoteMode: "project-follow",
      quoteProps: "consistent",
      operatorPosition: "start",
      "lineBreaks.jsxElement": "collapse",
      "lineBreaks.cssRules": "expand",
      "editor.tabSize": 8,
      "editor.insertSpaces": false
    });

    const operational = readOperationalSettings(cfg, dir);
    expect(operational.enable).toBe(true);
    expect(operational.debugLogs).toBe(true);

    const editorFormatting = readEditorFormattingSettings(cfg);
    expect(editorFormatting.tabWidth).toBe(2);
    expect(editorFormatting.quotes).toBe("single");
    expect(editorFormatting.htmlQuotes).toBe("auto");
    expect(editorFormatting.autoQuoteMode).toBe("project-follow");
    expect(editorFormatting.quoteProps).toBe("consistent");
    expect(editorFormatting.operatorPosition).toBe("start");
    expect(editorFormatting.lineBreaks?.jsxElement).toBe("collapse");
    expect(editorFormatting.lineBreaks?.cssRules).toBe("expand");

    const res = await resolveDocumentFormattingContext({
      uriScheme: "untitled",
      workspaceFolderFsPath: dir,
      workspaceConfig: cfg,
      configLoader: new ConfigLoader(),
      ignoreResolver: new IgnoreResolver()
    });

    expect(res.ignored).toBe(false);
    expect(res.source).toBe("editor");
    expect(res.config.tabWidth).toBe(2);
    expect(res.config.quotes).toBe("single");
    expect(res.config.lineBreaks.jsxElement).toBe("collapse");
    expect(readKeys.some((k) => k.startsWith("editor."))).toBe(false);
  });

  it("gives project .tzonebeautiful.json priority over VS Code settings, and explicit configPath highest priority", async () => {
    const dir = makeTempDir();
    mkdirSync(join(dir, "custom"), { recursive: true });
    mkdirSync(join(dir, "src"), { recursive: true });

    writeFileSync(join(dir, ".tzonebeautiful.json"), '{"tabWidth": 4, "quotes": "double"}\n', "utf8");
    writeFileSync(join(dir, "custom", "override.json"), '{"tabWidth": 6, "quotes": "single"}\n', "utf8");
    const targetFile = join(dir, "src", "app.ts");
    writeFileSync(targetFile, "const a = 1;\n", "utf8");

    const { cfg } = mockWorkspaceConfig({
      tabWidth: 2,
      quotes: "preserve"
    });

    const projectRes = await resolveDocumentFormattingContext({
      uriScheme: "file",
      fsPath: targetFile,
      workspaceFolderFsPath: dir,
      workspaceConfig: cfg,
      configLoader: new ConfigLoader(),
      ignoreResolver: new IgnoreResolver()
    });
    expect(projectRes.source).toBe("project");
    expect(projectRes.config.tabWidth).toBe(4);
    expect(projectRes.config.quotes).toBe("double");

    const { cfg: explicitCfg } = mockWorkspaceConfig({
      configPath: "custom/override.json",
      tabWidth: 2
    });

    const explicitRes = await resolveDocumentFormattingContext({
      uriScheme: "file",
      fsPath: targetFile,
      workspaceFolderFsPath: dir,
      workspaceConfig: explicitCfg,
      configLoader: new ConfigLoader(),
      ignoreResolver: new IgnoreResolver()
    });
    expect(explicitRes.source).toBe("explicit");
    expect(explicitRes.config.tabWidth).toBe(6);
    expect(explicitRes.config.quotes).toBe("single");
  });

  it("prefers language-scoped VS Code settings over non-language workspace/global settings", () => {
    const langCfg: VsCodeConfigLike = {
      get<T>(_section: string, def?: T): T | undefined {
        return def;
      },
      inspect<T>(section: string) {
        if (section === "tabWidth") {
          return {
            workspaceValue: 4 as unknown as T,
            workspaceLanguageValue: 2 as unknown as T
          };
        }
        return undefined;
      }
    };
    const parsed = readEditorFormattingSettings(langCfg);
    expect(parsed.tabWidth).toBe(2);
  });
});

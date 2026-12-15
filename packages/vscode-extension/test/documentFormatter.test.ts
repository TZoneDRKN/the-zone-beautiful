import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  ConfigLoader,
  FormatterRegistry,
  IgnoreResolver,
  applyLineEdits
} from "@the-zone-beautiful/core";
import { jsLanguagePlugin } from "@the-zone-beautiful/lang-js";
import { webLanguagePlugins } from "@the-zone-beautiful/lang-web";
import { provideDocumentEdits } from "../src/providers/documentFormatter.js";
import type { VsCodeConfigLike } from "../src/settings.js";
import type { DiagnosticsSink } from "../src/ui/diagnostics.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "tzb-ext-docfmt-"));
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

function makeDiagnosticsRecorder(): DiagnosticsSink & {
  logs: string[];
  errors: string[];
  clearCount: number;
} {
  const logs: string[] = [];
  const errors: string[] = [];
  let clearCount = 0;
  return {
    logs,
    errors,
    get clearCount() {
      return clearCount;
    },
    logDebug(msg: string) {
      logs.push(`[DEBUG] ${msg}`);
    },
    logInfo(msg: string) {
      logs.push(`[INFO] ${msg}`);
    },
    logWarning(msg: string) {
      logs.push(`[WARN] ${msg}`);
    },
    showError(msg: string) {
      errors.push(msg);
    },
    clearStatus() {
      clearCount++;
    }
  };
}

describe("VS Code DocumentFormattingEditProvider core adapter", () => {
  it("returns empty edits when disabled or ignored by .tzonebeautifulignore", async () => {
    const dir = makeTempDir();
    writeFileSync(join(dir, ".tzonebeautifulignore"), "skip.ts\n", "utf8");
    const registry = createRegistry();
    const diag = makeDiagnosticsRecorder();

    const disabledEdits = await provideDocumentEdits(
      {
        uriScheme: "file",
        filePath: join(dir, "ok.ts"),
        workspaceFolderFsPath: dir,
        languageId: "typescript",
        text: "const x=1"
      },
      {
        registry,
        configLoader: new ConfigLoader(),
        ignoreResolver: new IgnoreResolver(),
        workspaceConfig: makeConfig({ enable: false }),
        diagnostics: diag
      }
    );
    expect(disabledEdits).toEqual([]);

    const ignoredEdits = await provideDocumentEdits(
      {
        uriScheme: "file",
        filePath: join(dir, "skip.ts"),
        workspaceFolderFsPath: dir,
        languageId: "typescript",
        text: "const x=1"
      },
      {
        registry,
        configLoader: new ConfigLoader(),
        ignoreResolver: new IgnoreResolver(),
        workspaceConfig: makeConfig({ enable: true, debugLogs: true }),
        diagnostics: diag
      }
    );
    expect(ignoredEdits).toEqual([]);
    expect(diag.logs.some((l) => l.includes("Ignored"))).toBe(true);
  });

  it("emits minimal LineEdits for 2 dirty lines in a 500-line document and clears status", async () => {
    const dir = makeTempDir();
    const lines: string[] = [];
    for (let i = 0; i < 500; i++) {
      if (i === 120 || i === 380) {
        lines.push(`const v${i}=${i}`);
      } else {
        lines.push(`const v${i} = ${i};`);
      }
    }
    const source = `${lines.join("\n")}\n`;
    const diag = makeDiagnosticsRecorder();

    const edits = await provideDocumentEdits(
      {
        uriScheme: "file",
        filePath: join(dir, "big.ts"),
        workspaceFolderFsPath: dir,
        languageId: "typescript",
        text: source
      },
      {
        registry: createRegistry(),
        configLoader: new ConfigLoader(),
        ignoreResolver: new IgnoreResolver(),
        workspaceConfig: makeConfig({ enable: true }),
        diagnostics: diag
      }
    );

    expect(edits.length).toBe(2);
    expect(edits[0]?.startLine).toBe(120);
    expect(edits[1]?.startLine).toBe(380);
    const applied = applyLineEdits(source, edits);
    expect(applied).toContain("const v120 = 120;\n");
    expect(applied).toContain("const v380 = 380;\n");
    expect(diag.clearCount).toBe(1);
  });

  it("fails closed on PARSE_ERROR or CONFIG_ERROR, returning [] and reporting diagnostics", async () => {
    const dir = makeTempDir();
    const diag = makeDiagnosticsRecorder();

    const parseErrEdits = await provideDocumentEdits(
      {
        uriScheme: "file",
        filePath: join(dir, "bad.ts"),
        workspaceFolderFsPath: dir,
        languageId: "typescript",
        text: "const broken = ;\n"
      },
      {
        registry: createRegistry(),
        configLoader: new ConfigLoader(),
        ignoreResolver: new IgnoreResolver(),
        workspaceConfig: makeConfig({ enable: true }),
        diagnostics: diag
      }
    );
    expect(parseErrEdits).toEqual([]);
    expect(diag.errors.some((e) => e.includes("PARSE_ERROR"))).toBe(true);

    writeFileSync(join(dir, ".tzonebeautiful.json"), '{"tabWidth": 999}\n', "utf8");
    const cfgErrEdits = await provideDocumentEdits(
      {
        uriScheme: "file",
        filePath: join(dir, "ok.ts"),
        workspaceFolderFsPath: dir,
        languageId: "typescript",
        text: "const ok = 1;\n"
      },
      {
        registry: createRegistry(),
        configLoader: new ConfigLoader(),
        ignoreResolver: new IgnoreResolver(),
        workspaceConfig: makeConfig({ enable: true }),
        diagnostics: diag
      }
    );
    expect(cfgErrEdits).toEqual([]);
    expect(diag.errors.some((e) => e.includes("CONFIG_ERROR"))).toBe(true);
  });
});

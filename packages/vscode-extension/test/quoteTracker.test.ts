import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  BUILT_IN_DEFAULTS,
  ConfigLoader,
  IgnoreResolver,
  type ResolvedConfig
} from "@the-zone-beautiful/core";
import { WorkspaceQuoteTracker, type WorkspaceStateStore } from "../src/quoteTracker.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "tzb-quote-tracker-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function createMemoryStore(initial: Record<string, unknown> = {}): WorkspaceStateStore & {
  data: Record<string, unknown>;
} {
  const data: Record<string, unknown> = { ...initial };
  return {
    data,
    get<T>(key: string, defaultValue?: T): T | undefined {
      return key in data ? (data[key] as T) : defaultValue;
    },
    async update(key: string, value: unknown): Promise<void> {
      if (value === undefined) {
        delete data[key];
      } else {
        data[key] = value;
      }
    }
  };
}

describe("WorkspaceQuoteTracker (project-follow & project-majority)", () => {
  it("keeps learned preference when opening & saving a legacy opposite-quote file (Review Focus #3)", async () => {
    const dir = makeTempDir();
    const store = createMemoryStore();
    const tracker = new WorkspaceQuoteTracker(store);
    const config: ResolvedConfig = {
      ...BUILT_IN_DEFAULTS,
      quotes: "auto",
      jsxQuotes: "auto",
      autoQuoteMode: "project-follow"
    };
    const configLoader = new ConfigLoader();
    const ignoreResolver = new IgnoreResolver();

    // First file learns single quotes for jsStrings & jsImports
    const fileA = join(dir, "a.ts");
    const srcA = "import x from './x';\nexport const a = 'single';\n";
    writeFileSync(fileA, srcA, "utf8");
    tracker.recordOpenedDocument(fileA, "typescript", srcA);
    const hintsA = await tracker.resolveAutoQuoteHints({
      uri: fileA,
      workspaceKey: dir,
      projectRoot: dir,
      languageId: "typescript",
      source: srcA,
      config,
      configLoader,
      ignoreResolver
    });
    expect(hintsA?.jsImports).toBe("single");
    expect(hintsA?.jsStrings).toBe("single");

    // Legacy file with double quotes opens and saves WITHOUT changing anchors -> must NOT flip workspaceState!
    const legacyFile = join(dir, "legacy.ts");
    const legacySrc = 'import y from "./y";\nexport const b = "double";\n';
    tracker.recordOpenedDocument(legacyFile, "typescript", legacySrc);
    const hintsLegacy = await tracker.resolveAutoQuoteHints({
      uri: legacyFile,
      workspaceKey: dir,
      projectRoot: dir,
      languageId: "typescript",
      source: legacySrc,
      config,
      configLoader,
      ignoreResolver
    });
    expect(hintsLegacy?.jsImports).toBe("single");
    expect(hintsLegacy?.jsStrings).toBe("single");
    await tracker.updateSnapshotAfterFormat(
      legacyFile,
      "typescript",
      "import y from './y';\nexport const b = 'double';\n"
    );

    // Editing a later string (after first anchor) also keeps anchor 'single'
    const twoStrings = join(dir, "two.ts");
    const twoInitial = "const first = 'a';\nconst second = 'b';\n";
    tracker.recordOpenedDocument(twoStrings, "typescript", twoInitial);
    const twoEditedLater = 'const first = \'a\';\nconst second = "b";\n';
    const hintsLater = await tracker.resolveAutoQuoteHints({
      uri: twoStrings,
      workspaceKey: dir,
      projectRoot: dir,
      languageId: "typescript",
      source: twoEditedLater,
      config,
      configLoader,
      ignoreResolver
    });
    expect(hintsLater?.jsStrings).toBe("single");

    // Changing the FIRST anchor while open flips workspaceState cleanly
    const twoFlippedFirst = 'const first = "a";\nconst second = \'b\';\n';
    const hintsFlipped = await tracker.resolveAutoQuoteHints({
      uri: twoStrings,
      workspaceKey: dir,
      projectRoot: dir,
      languageId: "typescript",
      source: twoFlippedFirst,
      config,
      configLoader,
      ignoreResolver
    });
    expect(hintsFlipped?.jsStrings).toBe("double");
    expect(hintsFlipped?.jsImports).toBe("single");

    // Reset clears learned preferences
    await tracker.resetWorkspace(dir);
    writeFileSync(twoStrings, "const z = 'reset';\n", "utf8");
    tracker.invalidateProject();
    const afterReset = await tracker.resolveAutoQuoteHints({
      uri: fileA,
      workspaceKey: dir,
      projectRoot: dir,
      languageId: "typescript",
      source: srcA,
      config,
      configLoader,
      ignoreResolver
    });
    expect(afterReset?.jsStrings).toBe("single");
  });

  it("queries ProjectQuoteScanner without mutating workspaceState in project-majority mode", async () => {
    const dir = makeTempDir();
    writeFileSync(join(dir, "one.ts"), "const a = '1';\nconst b = '2';\n", "utf8");
    writeFileSync(join(dir, "two.ts"), "const c = '3';\n", "utf8");
    const store = createMemoryStore();
    const tracker = new WorkspaceQuoteTracker(store);
    const config: ResolvedConfig = {
      ...BUILT_IN_DEFAULTS,
      quotes: "auto",
      autoQuoteMode: "project-majority"
    };

    const hints = await tracker.resolveAutoQuoteHints({
      uri: join(dir, "three.ts"),
      workspaceKey: dir,
      projectRoot: dir,
      languageId: "typescript",
      source: 'const d = "4";\n',
      config,
      configLoader: new ConfigLoader(),
      ignoreResolver: new IgnoreResolver()
    });
    expect(hints?.jsStrings).toBe("single");
    expect(Object.keys(store.data)).toHaveLength(0);
  });
});

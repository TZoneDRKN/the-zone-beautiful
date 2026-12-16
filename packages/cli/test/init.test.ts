import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { validateConfig } from "@the-zone-beautiful/core";
import { STARTER_CONFIG_JSON, writeStarterConfig } from "../src/init.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "tzb-init-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("CLI --init starter configuration writer", () => {
  it("creates a valid .tzonebeautiful.json and refuses overwrite unless --force is passed", async () => {
    const dir = makeTempDir();
    const created = await writeStarterConfig(dir, false);
    expect(created.ok).toBe(true);
    if (created.ok) {
      expect(existsSync(created.path)).toBe(true);
      const parsed = JSON.parse(readFileSync(created.path, "utf8"));
      expect(() => validateConfig(parsed)).not.toThrow();
      expect(readFileSync(created.path, "utf8")).toBe(STARTER_CONFIG_JSON);
    }

    // Mutate file and verify overwrite protection when force=false
    writeFileSync(join(dir, ".tzonebeautiful.json"), '{"tabWidth": 2}\n', "utf8");
    const refused = await writeStarterConfig(dir, false);
    expect(refused.ok).toBe(false);
    expect(readFileSync(join(dir, ".tzonebeautiful.json"), "utf8")).toContain('"tabWidth": 2');

    // Also refuse overwrite if .tzonebeautiful.jsonc exists
    const dirJsonc = makeTempDir();
    writeFileSync(join(dirJsonc, ".tzonebeautiful.jsonc"), "{ /* existing */ }\n", "utf8");
    const refusedJsonc = await writeStarterConfig(dirJsonc, false);
    expect(refusedJsonc.ok).toBe(false);

    // Overwrite succeeds cleanly with force=true
    const forced = await writeStarterConfig(dir, true);
    expect(forced.ok).toBe(true);
    expect(readFileSync(join(dir, ".tzonebeautiful.json"), "utf8")).toBe(STARTER_CONFIG_JSON);

    // Force overwrite on existing .tzonebeautiful.jsonc overwrites .jsonc instead of creating shadowing .json
    const forcedJsonc = await writeStarterConfig(dirJsonc, true);
    expect(forcedJsonc.ok).toBe(true);
    if (forcedJsonc.ok) {
      expect(forcedJsonc.path).toBe(join(dirJsonc, ".tzonebeautiful.jsonc"));
      expect(existsSync(join(dirJsonc, ".tzonebeautiful.json"))).toBe(false);
      expect(readFileSync(forcedJsonc.path, "utf8")).toBe(STARTER_CONFIG_JSON);
    }
  });
});

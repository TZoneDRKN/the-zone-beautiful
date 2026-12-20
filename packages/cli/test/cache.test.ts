import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { BUILT_IN_DEFAULTS } from "@the-zone-beautiful/core";
import { parseCliArgs } from "../src/args.js";
import { computeConfigHash, computeSha256, FormatCache } from "../src/cache.js";
import { runCli, type CliIO } from "../src/runner.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "tzb-cache-test-"));
  tempDirs.push(dir);
  return dir;
}

function makeIO(cwd: string) {
  let out = "";
  let err = "";
  const io: CliIO = {
    cwd,
    stdin: (async function* () {})(),
    stdout(msg) {
      out += msg;
    },
    stderr(msg) {
      err += msg;
    }
  };
  return { io, getStdout: () => out, getStderr: () => err };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("CLI incremental cache (--cache / --cache-location)", () => {
  it("validates --cache and --cache-location flag combinations", () => {
    expect(parseCliArgs(["--check", "--cache", "."])).toMatchObject({
      ok: true,
      args: { mode: "check", cache: true }
    });
    expect(parseCliArgs(["-w", "--cache", "--cache-location", ".cache/tzb.json", "."])).toMatchObject({
      ok: true,
      args: { mode: "write", cache: true, cacheLocation: ".cache/tzb.json" }
    });
    expect(parseCliArgs(["--cache-location", "x.json", "--check", "."]).ok).toBe(false);
    expect(parseCliArgs(["--cache", "file.ts"]).ok).toBe(false);
    expect(parseCliArgs(["--cache", "--init"]).ok).toBe(false);
    expect(parseCliArgs(["--cache", "--stdin", "--stdin-filepath", "a.ts"]).ok).toBe(false);
  });

  it("persists clean entries, invalidates on config/version change, and recovers from corrupt JSON", async () => {
    const dir = makeTempDir();
    const cacheFile = join(dir, ".tzbcache");
    const fileA = join(dir, "a.ts");
    const contentHash = computeSha256("const a = 1;\n");
    const cfgHash1 = computeConfigHash(BUILT_IN_DEFAULTS, undefined);
    const cfgHash2 = computeConfigHash({ ...BUILT_IN_DEFAULTS, tabWidth: 2 }, undefined);

    const cache = new FormatCache(cacheFile, dir, "0.2.7");
    await cache.load();
    cache.markClean(fileA, contentHash, cfgHash1);
    await cache.save();

    const reloaded = new FormatCache(cacheFile, dir, "0.2.7");
    await reloaded.load();
    expect(reloaded.isCleanHit(fileA, contentHash, cfgHash1)).toBe(true);
    expect(reloaded.isCleanHit(fileA, contentHash, cfgHash2)).toBe(false);
    expect(reloaded.isCleanHit(fileA, computeSha256("const a = 2;\n"), cfgHash1)).toBe(false);

    const bumpedVersion = new FormatCache(cacheFile, dir, "0.3.0");
    await bumpedVersion.load();
    expect(bumpedVersion.isCleanHit(fileA, contentHash, cfgHash1)).toBe(false);

    writeFileSync(cacheFile, "{not valid json", "utf8");
    const recovered = new FormatCache(cacheFile, dir, "0.2.7");
    await recovered.load();
    expect(recovered.isCleanHit(fileA, contentHash, cfgHash1)).toBe(false);
  });

  it("caches clean runs, never caches dirty or broken files, and invalidates when config changes", async () => {
    const dir = makeTempDir();
    const good = join(dir, "good.ts");
    const dirty = join(dir, "dirty.ts");
    const broken = join(dir, "broken.ts");
    const cachePath = join(dir, ".custom-cache");

    writeFileSync(good, "const x = 1;\n", "utf8");
    writeFileSync(dirty, "const y=2", "utf8");

    // Initial check: dirty file returns 1 and is NOT cached; good IS cached
    const c1 = makeIO(dir);
    expect(await runCli(["--check", "--cache", "--cache-location", cachePath, good, dirty], c1.io)).toBe(1);
    expect(c1.getStdout().trim()).toBe("dirty.ts");
    expect(existsSync(cachePath)).toBe(true);
    const cacheJson1 = JSON.parse(readFileSync(cachePath, "utf8"));
    expect(Object.keys(cacheJson1.entries)).toEqual(["good.ts"]);

    // Second check: dirty.ts is still reported
    const c2 = makeIO(dir);
    expect(await runCli(["--check", "--cache", "--cache-location", cachePath, good, dirty], c2.io)).toBe(1);
    expect(c2.getStdout().trim()).toBe("dirty.ts");

    // Write formats dirty.ts and marks both clean
    const w1 = makeIO(dir);
    expect(await runCli(["--write", "--cache", "--cache-location", cachePath, good, dirty], w1.io)).toBe(0);
    const cacheJson2 = JSON.parse(readFileSync(cachePath, "utf8"));
    expect(Object.keys(cacheJson2.entries).sort()).toEqual(["dirty.ts", "good.ts"]);

    // Subsequent check passes with exit 0
    const c3 = makeIO(dir);
    expect(await runCli(["--check", "--cache", "--cache-location", cachePath, good, dirty], c3.io)).toBe(0);

    // Changing config invalidates the cached clean entry
    writeFileSync(join(dir, ".tzonebeautiful.json"), JSON.stringify({ semicolons: "remove" }), "utf8");
    const c4 = makeIO(dir);
    expect(await runCli(["--check", "--cache", "--cache-location", cachePath, good], c4.io)).toBe(1);
    expect(c4.getStdout().trim()).toBe("good.ts");

    // Broken file returns 2 and is never cached
    writeFileSync(broken, "const z = {{ bad }};\n", "utf8");
    const c5 = makeIO(dir);
    expect(await runCli(["--check", "--cache", "--cache-location", cachePath, broken], c5.io)).toBe(2);
    const cacheJson3 = JSON.parse(readFileSync(cachePath, "utf8"));
    expect(cacheJson3.entries["broken.ts"]).toBeUndefined();
  });

  it("handles subset runs without evicting previously cached files", async () => {
    const dir = makeTempDir();
    const a = join(dir, "a.ts");
    const b = join(dir, "b.ts");
    writeFileSync(a, "const a = 1;\n", "utf8");
    writeFileSync(b, "const b = 2;\n", "utf8");

    expect(await runCli(["--check", "--cache", a], makeIO(dir).io)).toBe(0);
    expect(await runCli(["--check", "--cache", b], makeIO(dir).io)).toBe(0);

    const cacheJson = JSON.parse(readFileSync(join(dir, ".tzonebeautifulcache"), "utf8"));
    expect(Object.keys(cacheJson.entries).sort()).toEqual(["a.ts", "b.ts"]);
  });
});

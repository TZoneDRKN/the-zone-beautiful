import { mkdtempSync, mkdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runCli, type CliIO } from "../src/runner.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "tzb-runner-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function createIo(cwd: string, stdinData = ""): {
  io: CliIO;
  stdout: string[];
  stderr: string[];
} {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const io: CliIO = {
    cwd,
    async *stdinIterator() {
      if (stdinData.length > 0) {
        yield stdinData;
      }
    },
    stdin: (async function* () {
      if (stdinData.length > 0) {
        yield stdinData;
      }
    })(),
    stdout(msg) {
      stdout.push(msg);
    },
    stderr(msg) {
      stderr.push(msg);
    }
  } as CliIO;
  return { io, stdout, stderr };
}

describe("CLI execution runner (--write, --check, --stdin, single-file default)", () => {
  it("handles --check exit codes 0, 1 (sorted relative dirty paths), and 2 on parse errors", async () => {
    const dir = makeTempDir();
    mkdirSync(join(dir, "sub"), { recursive: true });
    writeFileSync(join(dir, "sub", "b.ts"), "const b=2\n", "utf8");
    writeFileSync(join(dir, "a.ts"), "const a=1\n", "utf8");

    const dirtyRun = createIo(dir);
    const code1 = await runCli(["--check", "."], dirtyRun.io);
    expect(code1).toBe(1);
    const outText = dirtyRun.stdout.join("");
    expect(outText.indexOf("a.ts")).toBeGreaterThanOrEqual(0);
    expect(outText.indexOf("sub/b.ts") !== -1 || outText.indexOf("sub\\b.ts") !== -1).toBe(true);
    expect(outText.indexOf("a.ts")).toBeLessThan(
      Math.max(outText.indexOf("sub/b.ts"), outText.indexOf("sub\\b.ts"))
    );

    const writeRun = createIo(dir);
    expect(await runCli(["--write", "."], writeRun.io)).toBe(0);

    const cleanRun = createIo(dir);
    expect(await runCli(["--check", "."], cleanRun.io)).toBe(0);

    writeFileSync(join(dir, "broken.ts"), "const x = ;\n", "utf8");
    const errRun = createIo(dir);
    expect(await runCli(["--check", "."], errRun.io)).toBe(2);
    expect(errRun.stderr.join("")).toContain("PARSE_ERROR");
  });

  it("skips rewriting clean files in --write to preserve mtimeMs and batches cleanly", async () => {
    const dir = makeTempDir();
    const cleanPath = join(dir, "clean.ts");
    const dirtyPath = join(dir, "dirty.ts");
    writeFileSync(cleanPath, "const ok = 1;\n", "utf8");
    writeFileSync(dirtyPath, "const bad=2\n", "utf8");

    const past = new Date(Date.now() - 60_000);
    utimesSync(cleanPath, past, past);
    const mtimeBefore = statSync(cleanPath).mtimeMs;

    const run = createIo(dir);
    const code = await runCli(["--write", "."], run.io);
    expect(code).toBe(0);
    expect(statSync(cleanPath).mtimeMs).toBe(mtimeBefore);
    expect(readFileSync(dirtyPath, "utf8")).toBe("const bad = 2;\n");
  });

  it("prints single explicit file to stdout safely without writing disk, and refuses multi-file default with exit 2", async () => {
    const dir = makeTempDir();
    const fileA = join(dir, "a.ts");
    const fileB = join(dir, "b.ts");
    writeFileSync(fileA, "const a=1\n", "utf8");
    writeFileSync(fileB, "const b=2\n", "utf8");

    const single = createIo(dir);
    expect(await runCli([fileA], single.io)).toBe(0);
    expect(single.stdout.join("")).toBe("const a = 1;\n");
    expect(readFileSync(fileA, "utf8")).toBe("const a=1\n");

    const multi = createIo(dir);
    expect(await runCli([fileA, fileB], multi.io)).toBe(2);
    expect(multi.stderr.join("")).toMatch(/--write|--check/i);
  });

  it("honors .tzonebeautifulignore in --stdin --stdin-filepath, warns on broken embedded HTML, and warns on empty globs", async () => {
    const dir = makeTempDir();
    writeFileSync(join(dir, ".tzonebeautifulignore"), "ignored.ts\n", "utf8");

    const ignoredStdin = createIo(dir, "const   ugly=1");
    expect(await runCli(["--stdin", "--stdin-filepath", "ignored.ts"], ignoredStdin.io)).toBe(0);
    expect(ignoredStdin.stdout.join("")).toBe("const   ugly=1");

    const activeStdin = createIo(dir, "const ugly=1");
    expect(await runCli(["--stdin", "--stdin-filepath", "src/ok.ts"], activeStdin.io)).toBe(0);
    expect(activeStdin.stdout.join("")).toBe("const ugly = 1;\n");

    writeFileSync(
      join(dir, "page.html"),
      "<div>\n    <p>hi</p>\n    <script>const x = {{ bad }};</script>\n</div>\n",
      "utf8"
    );
    const htmlCheck = createIo(dir);
    const htmlCode = await runCli(["--check", "page.html"], htmlCheck.io);
    expect(htmlCode).toBe(0);
    expect(htmlCheck.stderr.join("")).toContain("[WARN]");

    const emptyGlob = createIo(dir);
    expect(await runCli(["--check", "nonexistent/*.tsx"], emptyGlob.io)).toBe(0);
    expect(emptyGlob.stderr.join("")).toContain("[WARN]");
  });

  it("formats single literal files with [id]/(group) paths and resolves config for targets outside cwd", async () => {
    const outer = makeTempDir();
    const cwdDir = makeTempDir();
    const routeDir = join(outer, "app", "(group)", "[id]");
    mkdirSync(routeDir, { recursive: true });
    writeFileSync(join(outer, ".tzonebeautiful.json"), JSON.stringify({ quotes: "single" }), "utf8");
    const pageFile = join(routeDir, "page.tsx");
    writeFileSync(pageFile, 'export const x="hi"\n', "utf8");

    const runOuter = createIo(cwdDir);
    expect(await runCli([pageFile], runOuter.io)).toBe(0);
    expect(runOuter.stdout.join("")).toBe("export const x = 'hi';\n");
  });
});

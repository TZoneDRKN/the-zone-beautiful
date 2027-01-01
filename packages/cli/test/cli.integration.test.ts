import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const CLI_BIN = resolve(import.meta.dirname, "../dist/cli.js");
const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "tzb-cli-e2e-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function runBin(args: string[], cwd: string, input?: string) {
  return spawnSync(process.execPath, [CLI_BIN, ...args], {
    cwd,
    input,
    encoding: "utf8"
  });
}

describe("Bundled CLI process-spawn integration tests", () => {
  it("reports --version and --help cleanly with exit code 0", () => {
    const cliPkg = JSON.parse(readFileSync(resolve(import.meta.dirname, "../package.json"), "utf8")) as {
      version: string;
    };
    const dir = makeTempDir();
    const ver = runBin(["--version"], dir);
    expect(ver.status).toBe(0);
    expect(ver.stdout.trim()).toBe(cliPkg.version);

    const help = runBin(["--help"], dir);
    expect(help.status).toBe(0);
    expect(help.stdout).toContain("Usage: tzone-beautiful");
  }, 30_000);

  it("executes --init, --check (1 -> --write -> 0), --stdin, CRLF, and PARSE_ERROR (2)", () => {
    const dir = makeTempDir();

    const init = runBin(["--init"], dir);
    expect(init.status).toBe(0);
    expect(existsSync(join(dir, ".tzonebeautiful.json"))).toBe(true);

    const filePath = join(dir, "comp.tsx");
    writeFileSync(
      filePath,
      "export function App() {\r\nreturn <div className={styles.wrapper}>\r\n{props.children}\r\n</div>;\r\n}\r\n",
      "utf8"
    );

    const checkDirty = runBin(["--check", "."], dir);
    expect(checkDirty.status).toBe(1);
    expect(checkDirty.stdout).toContain("comp.tsx");

    const write = runBin(["--write", "."], dir);
    expect(write.status).toBe(0);
    const written = readFileSync(filePath, "utf8");
    expect(written).toContain("\r\n");
    expect(written).toContain("<div className={styles.wrapper}>\r\n");

    const checkClean = runBin(["--check", "."], dir);
    expect(checkClean.status).toBe(0);

    const stdinRun = runBin(["--stdin", "--stdin-filepath", "x.css"], dir, ".a{color:red}");
    expect(stdinRun.status).toBe(0);
    expect(stdinRun.stdout).toBe(".a {\n    color: red;\n}\n");

    writeFileSync(join(dir, "bad.ts"), "const broken = ;\n", "utf8");
    const broken = runBin(["--check", "bad.ts"], dir);
    expect(broken.status).toBe(2);
    expect(broken.stderr).toContain("PARSE_ERROR");
  }, 30_000);

  it("resolves project-majority auto-quote hints across batch write/check and project-follow fallback", () => {
    const dir = makeTempDir();
    writeFileSync(
      join(dir, ".tzonebeautiful.json"),
      JSON.stringify({
        quotes: "auto",
        jsxQuotes: "auto",
        autoQuoteMode: "project-majority"
      }),
      "utf8"
    );

    writeFileSync(join(dir, "a.ts"), "import x from './x';\nexport const a = 'one';\nexport const b = 'two';\n", "utf8");
    writeFileSync(join(dir, "c.ts"), "import y from './y';\nexport const c = 'three';\n", "utf8");
    const minorityPath = join(dir, "minority.ts");
    writeFileSync(minorityPath, 'import z from "./z";\nexport const d = "four";\n', "utf8");

    const checkDirty = runBin(["--check", "."], dir);
    expect(checkDirty.status).toBe(1);
    expect(checkDirty.stdout).toContain("minority.ts");

    const writeRes = runBin(["--write", "."], dir);
    expect(writeRes.status).toBe(0);
    expect(readFileSync(minorityPath, "utf8")).toBe("import z from './z';\nexport const d = 'four';\n");

    const checkClean = runBin(["--check", "."], dir);
    expect(checkClean.status).toBe(0);

    // project-follow in stateless CLI falls back cleanly to project-majority
    writeFileSync(
      join(dir, ".tzonebeautiful.json"),
      JSON.stringify({
        quotes: "auto",
        autoQuoteMode: "project-follow"
      }),
      "utf8"
    );
    const stdinFollow = runBin(["--stdin", "--stdin-filepath", "extra.ts"], dir, 'const k = "v";\n');
    expect(stdinFollow.status).toBe(0);
    expect(stdinFollow.stdout).toBe("const k = 'v';\n");
  }, 30_000);

  it("formats a Python file with the bundled parser", () => {
    const dir = makeTempDir();
    const filePath = join(dir, "a.py");
    writeFileSync(filePath, "x=1\n", "utf8");

    const write = runBin(["--write", "."], dir);
    expect(write.stderr).toBe("");
    expect(write.status).toBe(0);
    expect(readFileSync(filePath, "utf8")).toBe("x = 1\n");
  }, 30_000);

  it("leaves a Python file in another encoding byte for byte", () => {
    const dir = makeTempDir();
    const filePath = join(dir, "a.py");
    const latin1 = Buffer.from('# -*- coding: latin-1 -*-\nnome="Jo\xe3o"\n', "latin1");
    writeFileSync(filePath, latin1);

    const write = runBin(["--write", "."], dir);
    expect(write.status).toBe(2);
    expect(write.stderr).toContain("UTF-8");
    expect(readFileSync(filePath).equals(latin1)).toBe(true);
  }, 30_000);

  it.each([
    ["a.js", 'const nome="Jo\xe3o"\n'],
    ["a.css", 'a{content:"Jo\xe3o"}\n'],
    ["a.json", '{"nome":"Jo\xe3o"}\n']
  ])("leaves %s in another encoding byte for byte", (name, text) => {
    const dir = makeTempDir();
    const filePath = join(dir, name);
    const latin1 = Buffer.from(text, "latin1");
    writeFileSync(filePath, latin1);

    for (const args of [["--write", "."], ["--check", "."], [name]]) {
      const result = runBin(args, dir);
      expect(result.status).toBe(2);
      expect(result.stderr).toContain("not valid UTF-8");
      expect(result.stdout).not.toContain("\ufffd");
    }
    expect(readFileSync(filePath).equals(latin1)).toBe(true);

    const piped = spawnSync(process.execPath, [CLI_BIN, "--stdin", "--stdin-filepath", name], {
      cwd: dir,
      input: latin1,
      encoding: "utf8"
    });
    expect(piped.status).toBe(2);
    expect(piped.stderr).toContain("not valid UTF-8");
    expect(piped.stdout).toBe("");
  }, 60_000);

  it("fails on a missing path and still lists unformatted files next to a parse error", () => {
    const dir = makeTempDir();
    writeFileSync(join(dir, "dirty.js"), "const a=1\n", "utf8");
    writeFileSync(join(dir, "broken.js"), "garbage {{{", "utf8");

    const missing = runBin(["--check", "nope.js"], dir);
    expect(missing.status).toBe(2);
    expect(missing.stderr).toContain("NOT_FOUND");

    const mixed = runBin(["--check", "."], dir);
    expect(mixed.status).toBe(2);
    expect(mixed.stderr).toContain("broken.js");
    expect(mixed.stdout).toContain("dirty.js");
  }, 30_000);
});

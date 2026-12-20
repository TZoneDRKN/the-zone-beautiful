import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runCli, type CliIO } from "../src/runner.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "tzb-prettier-import-"));
  tempDirs.push(dir);
  return dir;
}

function makeIO(cwd: string, stdinText = "") {
  let out = "";
  let err = "";
  const readable: CliIO = {
    cwd,
    stdin: (async function* () {
      if (stdinText) yield stdinText;
    })(),
    stdout(msg) {
      out += msg;
    },
    stderr(msg) {
      err += msg;
    }
  };
  return { io: readable, getStdout: () => out, getStderr: () => err };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("CLI --init --from-prettier and JSON/JSONC", () => {
  it("migrates .prettierrc.json options and warns on unsupported keys", async () => {
    const dir = makeTempDir();
    writeFileSync(
      join(dir, ".prettierrc.json"),
      JSON.stringify({
        tabWidth: 2,
        printWidth: 80,
        singleQuote: true,
        semi: false,
        trailingComma: "none",
        proseWrap: "always"
      }),
      "utf8"
    );

    const ctx = makeIO(dir);
    const code = await runCli(["--init", "--from-prettier"], ctx.io);
    expect(code).toBe(0);
    expect(ctx.getStderr()).toContain('Ignored unsupported option "proseWrap"');

    const generated = JSON.parse(readFileSync(join(dir, ".tzonebeautiful.json"), "utf8"));
    expect(generated.tabWidth).toBe(2);
    expect(generated.printWidth).toBe(80);
    expect(generated.quotes).toBe("single");
    expect(generated.semicolons).toBe("remove");
    expect(generated.trailingComma).toBe("none");
  });

  it("migrates package.json#prettier when no .prettierrc exists", async () => {
    const dir = makeTempDir();
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({
        name: "sample",
        prettier: {
          useTabs: true,
          jsxSingleQuote: true
        }
      }),
      "utf8"
    );

    const ctx = makeIO(dir);
    const code = await runCli(["--init", "--from-prettier"], ctx.io);
    expect(code).toBe(0);
    const generated = JSON.parse(readFileSync(join(dir, ".tzonebeautiful.json"), "utf8"));
    expect(generated.useTabs).toBe(true);
    expect(generated.jsxQuotes).toBe("single");
  });

  it("refuses JS Prettier config files safely", async () => {
    const dir = makeTempDir();
    const jsCfg = join(dir, ".prettierrc.js");
    writeFileSync(jsCfg, "module.exports = { semi: false };\n", "utf8");

    const ctx = makeIO(dir);
    const code = await runCli(["--init", "--from-prettier", jsCfg], ctx.io);
    expect(code).toBe(2);
    expect(ctx.getStderr()).toContain("static JSON/JSONC");
  });

  it("formats JSON and JSONC files via CLI", async () => {
    const dir = makeTempDir();
    const jsonPath = join(dir, "data.json");
    const jsoncPath = join(dir, "tsconfig.json");
    writeFileSync(jsonPath, '{"a":1,"b":2}', "utf8");
    writeFileSync(jsoncPath, '{\n// comment\n"compilerOptions":{"strict":true,}\n}', "utf8");

    const ctx = makeIO(dir);
    const code = await runCli(["--write", jsonPath, jsoncPath], ctx.io);
    expect(code).toBe(0);
    expect(readFileSync(jsonPath, "utf8")).toBe('{ "a": 1, "b": 2 }\n');
    expect(readFileSync(jsoncPath, "utf8")).toContain("// comment");
  });
});

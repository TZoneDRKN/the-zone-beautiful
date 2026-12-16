import { describe, expect, it } from "vitest";
import { formatHelpText, parseCliArgs } from "../src/args.js";

describe("CLI parseArgs argument parser & conflict validation", () => {
  it("parses write, check, stdin, config, init, force, version, and help flags", () => {
    expect(parseCliArgs(["-w", "src/**/*.ts"])).toEqual({
      ok: true,
      args: {
        mode: "write",
        patterns: ["src/**/*.ts"],
        force: false
      }
    });

    expect(parseCliArgs(["--check", "--config", "cfg.json", "."])).toEqual({
      ok: true,
      args: {
        mode: "check",
        patterns: ["."],
        configPath: "cfg.json",
        force: false
      }
    });

    expect(parseCliArgs(["--stdin", "--stdin-filepath", "foo.tsx"])).toEqual({
      ok: true,
      args: {
        mode: "stdin",
        patterns: [],
        stdinFilepath: "foo.tsx",
        force: false
      }
    });

    expect(parseCliArgs(["--init", "--force"])).toEqual({
      ok: true,
      args: {
        mode: "init",
        patterns: [],
        force: true
      }
    });

    expect(parseCliArgs(["-v"])).toMatchObject({ ok: true, args: { mode: "version" } });
    expect(parseCliArgs(["-h"])).toMatchObject({ ok: true, args: { mode: "help" } });
    expect(formatHelpText()).toContain("--stdin-filepath");
  });

  it("rejects conflicting flags, missing stdin-filepath, and unknown options", () => {
    const wc = parseCliArgs(["--write", "--check", "."]);
    expect(wc.ok).toBe(false);
    if (!wc.ok) expect(wc.error).toMatch(/write.*check|cannot.*both/i);

    const stdinPos = parseCliArgs(["--stdin", "--stdin-filepath", "a.ts", "a.ts"]);
    expect(stdinPos.ok).toBe(false);

    const stdinNoPath = parseCliArgs(["--stdin"]);
    expect(stdinNoPath.ok).toBe(false);
    if (!stdinNoPath.ok) expect(stdinNoPath.error).toMatch(/stdin-filepath/i);

    const bogus = parseCliArgs(["--bogus"]);
    expect(bogus.ok).toBe(false);

    const stdinCheck = parseCliArgs(["--stdin", "--check", "--stdin-filepath", "a.ts"]);
    expect(stdinCheck.ok).toBe(false);
    const stdinWrite = parseCliArgs(["--stdin", "--write", "--stdin-filepath", "a.ts"]);
    expect(stdinWrite.ok).toBe(false);
  });
});

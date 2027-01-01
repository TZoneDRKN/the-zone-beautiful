import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { expect } from "vitest";
import {
  BUILT_IN_DEFAULTS,
  formatDocument,
  FormatterRegistry,
  type ResolvedConfig
} from "@the-zone-beautiful/core";
import { createPythonPlugin, type PythonWasm } from "../src/index.js";

const require = createRequire(import.meta.url);

export async function loadTestWasm(): Promise<PythonWasm> {
  const [runtime, grammar] = await Promise.all([
    readFile(require.resolve("web-tree-sitter/web-tree-sitter.wasm")),
    readFile(require.resolve("tree-sitter-python/tree-sitter-python.wasm"))
  ]);
  return { runtime, grammar };
}

const registry = new FormatterRegistry();
registry.register(createPythonPlugin(loadTestWasm));

export const run = (source: string, overrides: Partial<ResolvedConfig> = {}, filePath = "a.py") =>
  formatDocument(registry, { source, filePath, config: { ...BUILT_IN_DEFAULTS, ...overrides } });

export const lines = (...rows: string[]): string => rows.join("\n") + "\n";

const DUMP = "import ast,sys;print(ast.dump(ast.parse(sys.stdin.buffer.read())))";
const python = ["python3", "python"].find((cmd) => spawnSync(cmd, ["-c", "pass"]).status === 0);
if (!python) {
  if (process.env.CI) {
    throw new Error("Python is required in CI to compare programs before and after formatting.");
  }
  console.warn("Python not found: before/after program comparison is skipped.");
}

/** CPython's own reading of a program, which formatting must not change. */
function astDump(source: string): string {
  if (!python) {
    return "";
  }
  const result = spawnSync(python, ["-I", "-X", "utf8", "-c", DUMP], { input: source, encoding: "utf8" });
  if (result.status !== 0) {
    throw new Error(`Python rejects this source:\n${result.stderr}`);
  }
  return result.stdout;
}

/** Formats, checking that a second pass changes nothing and that Python reads both programs the same. */
export async function format(source: string, overrides: Partial<ResolvedConfig> = {}, filePath = "a.py"): Promise<string> {
  const first = await run(source, overrides, filePath);
  if (!first.ok) {
    throw new Error(`${first.error.code}: ${first.error.message}`);
  }
  const second = await run(first.formatted, overrides, filePath);
  expect(second.ok && second.formatted).toBe(first.formatted);
  expect(astDump(first.formatted)).toBe(astDump(source));
  return first.formatted;
}

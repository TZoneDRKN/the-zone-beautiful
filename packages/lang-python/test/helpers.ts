import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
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

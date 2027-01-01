// Formats every file of the local Python standard library in memory and checks that CPython reads each
// program as before. Nothing is written. Run after `npm run build`.
import { execFileSync, spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const load = (name) => import(pathToFileURL(resolve(root, `packages/${name}/dist/index.js`)).href);
const { BUILT_IN_DEFAULTS, formatDocument, FormatterRegistry } = await load("core");
const { createPythonPlugin } = await load("lang-python");

const readWasm = (packageName, file) => readFileSync(require.resolve(`${packageName}/${file}`));
const registry = new FormatterRegistry();
registry.register(
  createPythonPlugin(async () => ({
    runtime: readWasm("web-tree-sitter", "web-tree-sitter.wasm"),
    grammar: readWasm("tree-sitter-python", "tree-sitter-python.wasm")
  }))
);

const python = process.argv[2] ?? "python";
const library = execFileSync(python, ["-I", "-c", "import sysconfig;print(sysconfig.get_paths()['stdlib'])"], {
  encoding: "utf8"
}).trim();
const files = readdirSync(library, { recursive: true })
  .filter((file) => file.endsWith(".py") && !file.split(/[\\/]/).includes("site-packages"))
  .map((file) => join(library, file));

const formatted = [];
const refused = [];
const unstable = [];
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const format = (source, filePath) => formatDocument(registry, { source, filePath, config: BUILT_IN_DEFAULTS });

for (const path of files) {
  let source;
  try {
    source = decoder.decode(readFileSync(path));
  } catch {
    refused.push([path, "not UTF-8"]);
    continue;
  }
  const first = await format(source, path);
  if (!first.ok) {
    refused.push([path, `${first.error.code}${first.error.line ? ` line ${first.error.line}` : ""}: ${first.error.message}`]);
    continue;
  }
  const second = await format(first.formatted, path);
  if (!second.ok || second.formatted !== first.formatted) {
    unstable.push(path);
  }
  formatted.push({ path, text: first.formatted });
}

const COMPARE = `
import ast, json, sys, warnings
warnings.simplefilter("ignore")
for row in sys.stdin.buffer:
    item = json.loads(row)
    with open(item["path"], "rb") as handle:
        original = handle.read()
    try:
        before = ast.dump(ast.parse(original))
    except (SyntaxError, ValueError):
        continue
    try:
        same = ast.dump(ast.parse(item["text"].encode("utf-8"))) == before
    except (SyntaxError, ValueError):
        same = False
    if not same:
        print(item["path"])
`;
const compared = spawnSync(python, ["-I", "-c", COMPARE], {
  input: formatted.map((item) => JSON.stringify(item)).join("\n"),
  encoding: "utf8",
  maxBuffer: 64 * 1024 * 1024
});
if (compared.status !== 0) {
  throw new Error(`The comparison failed:\n${compared.stderr}`);
}
const changed = compared.stdout.split(/\r?\n/).filter(Boolean);

console.log(`${library}: ${files.length} files, ${formatted.length} formatted, ${refused.length} refused.`);
for (const [path, reason] of refused) {
  console.log(`REFUSED ${path}: ${reason}`);
}
for (const path of unstable) {
  console.log(`UNSTABLE ${path}`);
}
for (const path of changed) {
  console.log(`CHANGED ${path}`);
}
console.log(`changed=${changed.length} unstable=${unstable.length} refused=${refused.length}`);
process.exitCode = changed.length + unstable.length > 0 ? 1 : 0;

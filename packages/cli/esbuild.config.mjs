import { execFileSync } from "node:child_process";
import { copyFileSync } from "node:fs";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const here = dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(readFileSync(resolve(here, "package.json"), "utf8"));
const tscBin = resolve(here, "../../node_modules/typescript/bin/tsc");

execFileSync(process.execPath, [tscBin, "-p", resolve(here, "tsconfig.json")], {
  stdio: "inherit"
});

await build({
  entryPoints: [resolve(here, "src/cli.ts")],
  outfile: resolve(here, "dist/cli.js"),
  bundle: true,
  platform: "node",
  target: "node20",
  format: "esm",
  mainFields: ["module", "main"],
  sourcemap: false,
  minify: true,
  define: {
    __CLI_VERSION__: JSON.stringify(pkg.version)
  },
  banner: {
    js: [
      "#!/usr/bin/env node",
      'import { createRequire as __createRequire } from "node:module";',
      "const require = __createRequire(import.meta.url);"
    ].join("\n")
  }
});

const require = createRequire(import.meta.url);
for (const [packageName, file] of [
  ["web-tree-sitter", "web-tree-sitter.wasm"],
  ["tree-sitter-python", "tree-sitter-python.wasm"]
]) {
  copyFileSync(require.resolve(`${packageName}/${file}`), resolve(here, "dist", file));
}

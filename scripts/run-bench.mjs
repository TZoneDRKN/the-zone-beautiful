import { execFileSync } from "node:child_process";
import { rmSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const outFile = resolve(root, "benchmarks/.bench-bundle.mjs");

try {
  await build({
    entryPoints: [resolve(root, "benchmarks/format.bench.ts")],
    outfile: outFile,
    bundle: true,
    platform: "node",
    target: "node20",
    format: "esm",
    mainFields: ["module", "main"],
    alias: {
      "@the-zone-beautiful/core": resolve(root, "packages/core/dist/index.js"),
      "@the-zone-beautiful/lang-js": resolve(root, "packages/lang-js/dist/index.js"),
      "@the-zone-beautiful/lang-web": resolve(root, "packages/lang-web/dist/index.js"),
      "@the-zone-beautiful/lang-json": resolve(root, "packages/lang-json/dist/index.js"),
      "@the-zone-beautiful/lang-python": resolve(root, "packages/lang-python/dist/index.js")
    },
    banner: {
      js: 'import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);'
    }
  });

  execFileSync(process.execPath, ["--expose-gc", outFile], {
    cwd: root,
    stdio: "inherit"
  });
} finally {
  rmSync(outFile, { force: true });
}

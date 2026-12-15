import { copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const here = dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(readFileSync(resolve(here, "package.json"), "utf8"));

await build({
  entryPoints: [resolve(here, "src/extension.ts")],
  outfile: resolve(here, "dist/extension.js"),
  bundle: true,
  platform: "node",
  target: "node20",
  format: "cjs",
  mainFields: ["module", "main"],
  external: ["vscode"],
  sourcemap: false,
  minify: true,
  define: {
    __EXT_VERSION__: JSON.stringify(pkg.version)
  }
});

// Stage JSON schema inside extension directory so contributes.jsonValidation resolves in .vsix
const schemaDir = resolve(here, "schemas");
mkdirSync(schemaDir, { recursive: true });
copyFileSync(
  resolve(here, "../../schemas/tzonebeautiful.schema.json"),
  resolve(schemaDir, "tzonebeautiful.schema.json")
);

// Build Extension Host E2E runner/suite when present
const e2eRunTest = resolve(here, "test/e2e/runTest.ts");
const e2eSuite = resolve(here, "test/e2e/extension.e2e.test.ts");
if (existsSync(e2eRunTest) && existsSync(e2eSuite)) {
  await build({
    entryPoints: [e2eRunTest, e2eSuite],
    outdir: resolve(here, "dist/test/e2e"),
    bundle: true,
    platform: "node",
    target: "node20",
    format: "cjs",
    external: ["vscode", "mocha", "@vscode/test-electron"],
    sourcemap: true
  });
}

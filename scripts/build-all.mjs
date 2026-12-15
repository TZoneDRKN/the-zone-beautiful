import { execFileSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const tscBin = resolve(root, "node_modules/typescript/bin/tsc");

execFileSync(process.execPath, [tscBin, "-b", resolve(root, "tsconfig.json")], {
  cwd: root,
  stdio: "inherit"
});

execFileSync(process.execPath, [resolve(root, "packages/cli/esbuild.config.mjs")], {
  cwd: resolve(root, "packages/cli"),
  stdio: "inherit"
});

execFileSync(process.execPath, [resolve(root, "packages/vscode-extension/esbuild.config.mjs")], {
  cwd: resolve(root, "packages/vscode-extension"),
  stdio: "inherit"
});

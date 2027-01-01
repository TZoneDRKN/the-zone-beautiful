import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const vsce = require("@vscode/vsce");

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const extDir = resolve(root, "packages/vscode-extension");
const maxVsixBytes = 3 * 1024 * 1024; // 3,145,728 bytes

function collectPackageJsonFiles() {
  const results = [resolve(root, "package.json")];
  const packagesDir = resolve(root, "packages");
  for (const entry of readdirSync(packagesDir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      const candidate = join(packagesDir, entry.name, "package.json");
      if (existsSync(candidate)) {
        results.push(candidate);
      }
    }
  }
  return results;
}

// 1. Verify zero Prettier dependency anywhere in manifests or lockfile
for (const manifestPath of collectPackageJsonFiles()) {
  const pkg = JSON.parse(readFileSync(manifestPath, "utf8"));
  for (const section of ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"]) {
    const deps = pkg[section];
    if (deps && typeof deps === "object") {
      assert.equal(
        deps["prettier"],
        undefined,
        `Found forbidden prettier dependency in ${manifestPath}`
      );
      assert.equal(
        deps["esbenp.prettier-vscode"],
        undefined,
        `Found forbidden prettier-vscode dependency in ${manifestPath}`
      );
    }
  }
}

const lockfilePath = resolve(root, "package-lock.json");
assert.ok(existsSync(lockfilePath), "Missing package-lock.json");
const lockJson = JSON.parse(readFileSync(lockfilePath, "utf8"));
for (const pkgPath of Object.keys(lockJson.packages ?? {})) {
  const seg = pkgPath.split("node_modules/").pop();
  assert.notEqual(seg, "prettier", `Found forbidden "prettier" entry in package-lock.json (${pkgPath})`);
  assert.notEqual(
    seg,
    "esbenp.prettier-vscode",
    `Found forbidden "esbenp.prettier-vscode" entry in package-lock.json (${pkgPath})`
  );
}

// 2. Verify Marketplace README/CHANGELOG asset hygiene
for (const docFile of ["README.md", "CHANGELOG.md"]) {
  const content = readFileSync(resolve(extDir, docFile), "utf8");
  assert.equal(/\.svg\b/i.test(content), false, `Forbidden SVG image reference found in ${docFile}`);
  const urls = content.match(/\bhttps?:\/\/[^\s)>"]+/gi) ?? [];
  for (const url of urls) {
    assert.ok(
      url.toLowerCase().startsWith("https://"),
      `External URL must use https:// in ${docFile}: ${url}`
    );
  }
}

// 3. Verify PNG icon header and dimensions >= 128x128
const iconPath = resolve(extDir, "assets/icon.png");
assert.ok(existsSync(iconPath), "Missing extension PNG icon at assets/icon.png");
const iconBuf = readFileSync(iconPath);
const pngMagic = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
assert.ok(iconBuf.subarray(0, 8).equals(pngMagic), "assets/icon.png is not a valid PNG");
const iconWidth = iconBuf.readUInt32BE(16);
const iconHeight = iconBuf.readUInt32BE(20);
assert.ok(iconWidth >= 128 && iconHeight >= 128, `Icon must be >= 128x128 (got ${iconWidth}x${iconHeight})`);

// 4. Verify vsce file list and package .vsix <= 3 MB
assert.ok(existsSync(resolve(extDir, "dist/extension.js")), "Missing built dist/extension.js");

const listed = await vsce.listFiles({
  cwd: extDir,
  packageManager: vsce.PackageManager.None
});
const normalizedListed = listed.map((p) => p.replaceAll("\\", "/")).sort();
const expectedFiles = [
  "CHANGELOG.md",
  "LICENSE",
  "README.md",
  "THIRD_PARTY_NOTICES.txt",
  "assets/icon.png",
  "dist/extension.js",
  "l10n/bundle.l10n.pt-br.json",
  "package.json",
  "package.nls.json",
  "package.nls.pt-br.json",
  "schemas/tzonebeautiful.schema.json",
  "schemas/tzonebeautiful.schema.pt-br.json",
  "dist/web-tree-sitter.wasm",
  "dist/tree-sitter-python.wasm"
].sort();

assert.deepEqual(
  normalizedListed,
  expectedFiles,
  `vsce ls mismatch!\nExpected: ${expectedFiles.join(", ")}\nActual:   ${normalizedListed.join(", ")}`
);

const noticesPath = resolve(extDir, "THIRD_PARTY_NOTICES.txt");
assert.ok(existsSync(noticesPath), "Missing generated THIRD_PARTY_NOTICES.txt");
const noticesStats = statSync(noticesPath);
assert.ok(noticesStats.size > 500, `THIRD_PARTY_NOTICES.txt unexpectedly small (${noticesStats.size} bytes)`);
const noticesContent = readFileSync(noticesPath, "utf8");
for (const dep of ["@babel/parser", "parse5", "postcss", "jsonc-parser", "ignore", "diff", "web-tree-sitter", "tree-sitter-python"]) {
  assert.ok(
    noticesContent.includes(`Component: ${dep}@`),
    `Missing bundled dependency notice for ${dep} in THIRD_PARTY_NOTICES.txt`
  );
}
assert.equal(
  /[A-Za-z]:\\Users\\|\/Users\/|\/home\//.test(noticesContent),
  false,
  "Found local filesystem path inside THIRD_PARTY_NOTICES.txt"
);

const extPkg = JSON.parse(readFileSync(resolve(extDir, "package.json"), "utf8"));
const rootPkg = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8"));
const semverRe = /^\d+\.\d+\.\d+$/;
assert.match(rootPkg.version, semverRe, `Root package.json version must follow SemVer x.x.x (got ${rootPkg.version})`);
for (const manifestPath of collectPackageJsonFiles()) {
  const pkg = JSON.parse(readFileSync(manifestPath, "utf8"));
  assert.match(pkg.version, semverRe, `Version must follow SemVer x.x.x in ${manifestPath}`);
  assert.equal(
    pkg.version,
    rootPkg.version,
    `Lockstep SemVer mismatch in ${manifestPath}: expected ${rootPkg.version}, got ${pkg.version}`
  );
}

for (const [label, fileRel, exportName] of [
  ["core", "packages/core/src/index.ts", "CORE_VERSION"],
  ["lang-js", "packages/lang-js/src/index.ts", "LANG_JS_VERSION"],
  ["lang-web", "packages/lang-web/src/index.ts", "LANG_WEB_VERSION"],
  ["lang-json", "packages/lang-json/src/index.ts", "LANG_JSON_VERSION"],
  ["lang-python", "packages/lang-python/src/index.ts", "LANG_PYTHON_VERSION"]
]) {
  const src = readFileSync(resolve(root, fileRel), "utf8");
  const match = src.match(new RegExp(`export const ${exportName}\\s*=\\s*"([^"]+)"`));
  assert.ok(match, `Missing ${exportName} export in ${fileRel}`);
  assert.equal(
    match[1],
    rootPkg.version,
    `Lockstep SemVer mismatch in ${label} (${fileRel}): expected ${rootPkg.version}, got ${match[1]}`
  );
}

const changelogContent = readFileSync(resolve(extDir, "CHANGELOG.md"), "utf8");
assert.ok(
  changelogContent.includes(`## ${rootPkg.version}`),
  `Missing "## ${rootPkg.version}" section in packages/vscode-extension/CHANGELOG.md`
);

const vsixPath = resolve(extDir, `${extPkg.name}-${extPkg.version}.vsix`);
await vsce.createVSIX({
  cwd: extDir,
  dependencies: false,
  packagePath: vsixPath,
  baseImagesUrl: "https://raw.githubusercontent.com/TZoneDRKN/the-zone-beautiful/main/packages/vscode-extension",
  baseContentUrl: "https://github.com/TZoneDRKN/the-zone-beautiful/blob/main/packages/vscode-extension"
});

assert.ok(existsSync(vsixPath), `Failed to produce .vsix at ${vsixPath}`);
const vsixStats = statSync(vsixPath);
assert.ok(
  vsixStats.size <= maxVsixBytes,
  `.vsix size ${vsixStats.size} bytes exceeds limit ${maxVsixBytes} bytes (3 MB)`
);

console.log(
  `AUDIT_PASS: files=${normalizedListed.length}, icon=${iconWidth}x${iconHeight}, vsix=${vsixPath} (${vsixStats.size} bytes)`
);

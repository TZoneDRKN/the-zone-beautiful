import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const pkg = JSON.parse(readFileSync(resolve(here, "package.json"), "utf8"));

function normalizeHttpsUrl(raw) {
  let candidate = typeof raw === "string" ? raw : raw && typeof raw.url === "string" ? raw.url : "";
  candidate = candidate.trim();
  if (!candidate) return undefined;
  candidate = candidate.replace(/^git\+/, "");
  if (candidate.startsWith("git://")) {
    candidate = `https://${candidate.slice("git://".length)}`;
  } else if (candidate.startsWith("ssh://git@")) {
    candidate = `https://${candidate.slice("ssh://git@".length)}`;
  } else if (candidate.startsWith("git@github.com:")) {
    candidate = `https://github.com/${candidate.slice("git@github.com:".length)}`;
  } else if (candidate.startsWith("github:")) {
    candidate = `https://github.com/${candidate.slice("github:".length)}`;
  } else if (candidate.startsWith("http://")) {
    candidate = `https://${candidate.slice("http://".length)}`;
  }
  candidate = candidate.replace(/\.git(?=#|$)/, "");
  return candidate.startsWith("https://") ? candidate : undefined;
}

// `copied` names packages whose files ship in the extension without going through the bundler.
function generateThirdPartyNotices(metafile, outPath, copied) {
  const pkgDirs = new Map(copied.map((name) => [dirname(require.resolve(`${name}/package.json`)).replaceAll("\\", "/"), name]));
  for (const input of Object.keys(metafile?.inputs ?? {})) {
    const absInput = resolve(process.cwd(), input).replaceAll("\\", "/");
    const marker = "/node_modules/";
    const idx = absInput.lastIndexOf(marker);
    if (idx === -1) continue;
    const after = absInput.slice(idx + marker.length);
    const parts = after.split("/");
    const pkgName = parts[0]?.startsWith("@") ? `${parts[0]}/${parts[1]}` : parts[0];
    if (!pkgName || pkgName.startsWith("@the-zone-beautiful/")) continue;
    const pkgDir = absInput.slice(0, idx + marker.length) + pkgName;
    if (!pkgDirs.has(pkgDir)) {
      pkgDirs.set(pkgDir, pkgName);
    }
  }

  const components = new Map();
  for (const pkgDir of pkgDirs.keys()) {
    const manifestPath = join(pkgDir, "package.json");
    if (!existsSync(manifestPath)) continue;
    const meta = JSON.parse(readFileSync(manifestPath, "utf8"));
    const id = `${meta.name}@${meta.version}`;
    if (components.has(id)) continue;

    const files = readdirSync(pkgDir);
    const licFile = files.find((f) => /^licen[cs]e([.-].+)?$/i.test(f));
    const licText = licFile
      ? readFileSync(join(pkgDir, licFile), "utf8").replace(/\r\n/g, "\n").trim()
      : `License: ${meta.license ?? "See package metadata"}`;

    const sourceUrl = normalizeHttpsUrl(meta.homepage) ?? normalizeHttpsUrl(meta.repository);
    components.set(id, {
      id,
      name: meta.name,
      version: meta.version,
      license: meta.license ?? "UNKNOWN",
      sourceUrl,
      licText
    });
  }

  const sorted = [...components.values()].sort((a, b) => a.id.localeCompare(b.id));
  const divider = "=".repeat(80);
  const sections = [
    [
      "The Zone Beautiful — Third-Party Software Notices",
      "",
      "This extension bundles code from the third-party open-source packages listed",
      "below. Their respective copyright notices and license texts are reproduced",
      "verbatim."
    ].join("\n")
  ];

  for (const comp of sorted) {
    const header = [
      `Component: ${comp.name}@${comp.version}`,
      `License: ${comp.license}`
    ];
    if (comp.sourceUrl) {
      header.push(`Source: ${comp.sourceUrl}`);
    }
    sections.push(`${header.join("\n")}\n\n${comp.licText}`);
  }

  writeFileSync(outPath, `${sections.join(`\n\n${divider}\n\n`)}\n`, "utf8");
}

const extBuild = await build({
  entryPoints: [resolve(here, "src/extension.ts")],
  outfile: resolve(here, "dist/extension.js"),
  bundle: true,
  metafile: true,
  platform: "node",
  target: "node20",
  format: "cjs",
  mainFields: ["module", "main"],
  // The ES module build of the parser reads `import.meta.url`, which a CommonJS bundle lacks.
  alias: { "web-tree-sitter": require.resolve("web-tree-sitter") },
  external: ["vscode"],
  sourcemap: false,
  minify: true,
  define: {
    __EXT_VERSION__: JSON.stringify(pkg.version)
  }
});

// The parser and its Python grammar are loaded from `.wasm` files shipped beside the bundle.
for (const [packageName, file] of [
  ["web-tree-sitter", "web-tree-sitter.wasm"],
  ["tree-sitter-python", "tree-sitter-python.wasm"]
]) {
  copyFileSync(require.resolve(`${packageName}/${file}`), resolve(here, "dist", file));
}

generateThirdPartyNotices(extBuild.metafile, resolve(here, "THIRD_PARTY_NOTICES.txt"), ["tree-sitter-python"]);

// Stage JSON schema inside extension directory so contributes.jsonValidation resolves in .vsix
const schemaDir = resolve(here, "schemas");
mkdirSync(schemaDir, { recursive: true });
for (const file of ["tzonebeautiful.schema.json", "tzonebeautiful.schema.pt-br.json"]) {
  copyFileSync(resolve(here, "../../schemas", file), resolve(schemaDir, file));
}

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

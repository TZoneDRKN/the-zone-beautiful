import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { FormatterRegistry, IgnoreResolver } from "@the-zone-beautiful/core";
import { jsLanguagePlugin } from "@the-zone-beautiful/lang-js";
import { webLanguagePlugins } from "@the-zone-beautiful/lang-web";
import { jsonLanguagePlugins } from "@the-zone-beautiful/lang-json";
import { createPythonPlugin } from "@the-zone-beautiful/lang-python";
import { discoverTargetFiles } from "../src/files.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "tzb-files-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function createRegistry(): FormatterRegistry {
  const registry = new FormatterRegistry();
  registry.register(jsLanguagePlugin);
  for (const plugin of webLanguagePlugins) {
    registry.register(plugin);
  }
  return registry;
}

describe("CLI file discovery & nested ignore resolution", () => {
  it("expands directory/glob inputs, normalizes Windows slashes, and filters V1 extensions + ignores", async () => {
    const dir = makeTempDir();
    mkdirSync(join(dir, "src", "nested"), { recursive: true });
    mkdirSync(join(dir, "node_modules", "pkg"), { recursive: true });
    mkdirSync(join(dir, ".git"), { recursive: true });

    writeFileSync(join(dir, ".gitignore"), "src/gitignored.ts\n", "utf8");
    writeFileSync(join(dir, ".tzonebeautifulignore"), "*.gen.tsx\n", "utf8");
    writeFileSync(join(dir, "src", ".tzonebeautifulignore"), "nested/secret.css\n", "utf8");

    writeFileSync(join(dir, "src", "app.tsx"), "const x = 1;\n", "utf8");
    writeFileSync(join(dir, "src", "gitignored.ts"), "const g = 1;\n", "utf8");
    writeFileSync(join(dir, "src", "auto.gen.tsx"), "const a = 1;\n", "utf8");
    writeFileSync(join(dir, "src", "nested", "theme.scss"), "$a: 1;\n", "utf8");
    writeFileSync(join(dir, "src", "nested", "secret.css"), ".x{}\n", "utf8");
    writeFileSync(join(dir, "README.md"), "# ignore md in globs\n", "utf8");
    writeFileSync(join(dir, "node_modules", "pkg", "index.js"), "export {};\n", "utf8");
    writeFileSync(join(dir, ".git", "hook.js"), "console.log(1);\n", "utf8");

    const registry = createRegistry();
    const ignoreResolver = new IgnoreResolver();

    const byDot = await discoverTargetFiles(["."], dir, registry, ignoreResolver);
    expect(byDot.unsupportedExplicit).toEqual([]);
    expect(byDot.files).toEqual([
      resolve(dir, "src", "app.tsx"),
      resolve(dir, "src", "nested", "theme.scss")
    ]);

    // Windows backslash input normalization
    const byWinGlob = await discoverTargetFiles(["src\\**\\*.tsx"], dir, registry, ignoreResolver);
    expect(byWinGlob.files).toEqual([resolve(dir, "src", "app.tsx")]);
  });

  it("skips Python virtual environments and installed packages", async () => {
    const dir = makeTempDir();
    for (const folder of [".venv", "env/Lib/site-packages"]) {
      mkdirSync(join(dir, folder), { recursive: true });
    }
    for (const file of ["a.py", ".venv/b.py", "env/Lib/site-packages/c.py"]) {
      writeFileSync(join(dir, file), "x = 1\n", "utf8");
    }
    const registry = createRegistry();
    registry.register(createPythonPlugin(() => Promise.reject(new Error("discovery never loads the parser"))));

    const result = await discoverTargetFiles(["."], dir, registry, new IgnoreResolver());
    expect(result.files).toEqual([resolve(dir, "a.py")]);
  });

  it("reports explicit unsupported files in unsupportedExplicit", async () => {
    const dir = makeTempDir();
    writeFileSync(join(dir, "README.md"), "# hi\n", "utf8");
    const registry = createRegistry();
    const ignoreResolver = new IgnoreResolver();

    const res = await discoverTargetFiles(["README.md"], dir, registry, ignoreResolver);
    expect(res.files).toEqual([]);
    expect(res.unsupportedExplicit).toEqual([resolve(dir, "README.md")]);
  });

  it("discovers literal files and directories containing glob metacharacters like [id] and (group)", async () => {
    const dir = makeTempDir();
    const routeDir = join(dir, "app", "(marketing)", "users", "[id]");
    mkdirSync(routeDir, { recursive: true });
    const pagePath = join(routeDir, "page.tsx");
    writeFileSync(pagePath, "export const Page = () => <div />;\n", "utf8");

    const registry = createRegistry();
    const ignoreResolver = new IgnoreResolver();

    const byFile = await discoverTargetFiles(
      ["app/(marketing)/users/[id]/page.tsx"],
      dir,
      registry,
      ignoreResolver
    );
    expect(byFile.files).toEqual([resolve(pagePath)]);

    const byDir = await discoverTargetFiles(["app/(marketing)/users/[id]"], dir, registry, ignoreResolver);
    expect(byDir.files).toEqual([resolve(pagePath)]);
  });

  it("reports literal paths that do not exist instead of silently skipping them", async () => {
    const dir = makeTempDir();
    writeFileSync(join(dir, "a.ts"), "export {};\n", "utf8");
    const registry = createRegistry();
    const result = await discoverTargetFiles(
      ["a.ts", "missing.ts", "none/**/*.ts"],
      dir,
      registry,
      new IgnoreResolver()
    );
    expect(result.files).toEqual([resolve(dir, "a.ts")]);
    expect(result.missing).toEqual(["missing.ts"]);
  });

  it("includes dot files and dot folders, except version-control data and Yarn's generated files", async () => {
    const dir = makeTempDir();
    for (const folder of [".vscode", ".devcontainer", ".git", ".yarn/releases"]) {
      mkdirSync(join(dir, folder), { recursive: true });
    }
    for (const file of [
      ".eslintrc.cjs",
      ".vscode/settings.json",
      ".devcontainer/devcontainer.json",
      ".git/hook.js",
      ".yarn/releases/yarn.cjs",
      ".pnp.cjs"
    ]) {
      writeFileSync(join(dir, file), "{}\n", "utf8");
    }
    const registry = createRegistry();
    for (const plugin of jsonLanguagePlugins) {
      registry.register(plugin);
    }

    const expected = [".devcontainer/devcontainer.json", ".eslintrc.cjs", ".vscode/settings.json"]
      .map((file) => resolve(dir, file))
      .sort();
    for (const pattern of [".", "**/*.{json,cjs,js}"]) {
      const result = await discoverTargetFiles([pattern], dir, registry, new IgnoreResolver());
      expect(result.files).toEqual(expected);
    }
    expect(registry.inferLanguageId(resolve(dir, ".devcontainer/devcontainer.json"))).toBe("jsonc");
    expect(registry.inferLanguageId(resolve(dir, ".devcontainer.json"))).toBe("jsonc");
  });

  it("skips build output in dist/ when expanding directories, but not explicit files", async () => {
    const dir = makeTempDir();
    mkdirSync(join(dir, "src"), { recursive: true });
    mkdirSync(join(dir, "dist"), { recursive: true });
    writeFileSync(join(dir, "src", "a.ts"), "export {};\n", "utf8");
    writeFileSync(join(dir, "dist", "a.js"), "exports.a = 1;\n", "utf8");
    const registry = createRegistry();

    const expanded = await discoverTargetFiles(["."], dir, registry, new IgnoreResolver());
    expect(expanded.files).toEqual([resolve(dir, "src", "a.ts")]);

    const explicit = await discoverTargetFiles(["dist/a.js"], dir, registry, new IgnoreResolver());
    expect(explicit.files).toEqual([resolve(dir, "dist", "a.js")]);
  });
});

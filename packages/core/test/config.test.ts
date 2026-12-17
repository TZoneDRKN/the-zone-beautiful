import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { BUILT_IN_DEFAULTS } from "../src/config/defaults.js";
import { IgnoreResolver } from "../src/config/ignore.js";
import { ConfigLoader } from "../src/config/loader.js";
import { ConfigValidationError, validateConfig } from "../src/config/validator.js";

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "tzb-config-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("Configuration discovery, validation, overrides & ignore engine", () => {
  it("reports an explicit config directory as a configuration validation error", async () => {
    await expect(new ConfigLoader().resolveConfig({ explicitConfigPath: createTempDir() }))
      .rejects.toBeInstanceOf(ConfigValidationError);
  });

  it("parses .tzonebeautiful.jsonc with comments and /* or // inside override globs", async () => {
    const root = createTempDir();
    mkdirSync(join(root, "src", "components"), { recursive: true });
    writeFileSync(
      join(root, ".tzonebeautiful.jsonc"),
      `{
        // Global settings
        "tabWidth": 2,
        "overrides": [
          {
            "files": ["src/**/*.tsx", "vendor/*"],
            "options": {
              "tabWidth": 4,
              "lineBreaks": {
                "jsxElement": "collapse"
              }
            }
          }
        ]
      }`,
      "utf8"
    );

    const loader = new ConfigLoader();
    const res = await loader.resolveConfig({
      filePath: join(root, "src", "components", "Button.tsx"),
      workspaceRoot: root
    });

    expect(res.source).toBe("project");
    expect(res.config.tabWidth).toBe(4);
    expect(res.config.lineBreaks.jsxElement).toBe("collapse");
    // Deep-merged: other lineBreaks keys stay "preserve"
    expect(res.config.lineBreaks.objectLiteral).toBe("preserve");
  });

  it("enforces two-tier precedence and explicitConfigPath override", async () => {
    const root = createTempDir();
    const sub = join(root, "app");
    mkdirSync(sub, { recursive: true });

    const loader = new ConfigLoader();

    // 1. No project config: editorFormatting overrides defaults
    const noProject = await loader.resolveConfig({
      filePath: join(sub, "index.ts"),
      workspaceRoot: root,
      editorFormatting: { tabWidth: 2, quotes: "single" }
    });
    expect(noProject.source).toBe("editor");
    expect(noProject.config.tabWidth).toBe(2);
    expect(noProject.config.quotes).toBe("single");

    // 2. Project config exists: ignores editorFormatting completely
    writeFileSync(
      join(root, ".tzonebeautiful.json"),
      JSON.stringify({ quotes: "double" }),
      "utf8"
    );
    const withProject = await loader.resolveConfig({
      filePath: join(sub, "index.ts"),
      workspaceRoot: root,
      editorFormatting: { tabWidth: 2, quotes: "single" }
    });
    expect(withProject.source).toBe("project");
    expect(withProject.config.tabWidth).toBe(BUILT_IN_DEFAULTS.tabWidth);
    expect(withProject.config.quotes).toBe("double");

    // 3. explicitConfigPath overrides discovered project config
    const customPath = join(root, "custom.json");
    writeFileSync(customPath, JSON.stringify({ tabWidth: 8 }), "utf8");
    const withExplicit = await loader.resolveConfig({
      filePath: join(sub, "index.ts"),
      workspaceRoot: root,
      explicitConfigPath: customPath,
      editorFormatting: { tabWidth: 2 }
    });
    expect(withExplicit.source).toBe("explicit");
    expect(withExplicit.config.tabWidth).toBe(8);
  });

  it("matches basename-only override globs like *.tsx across nested directories relative to config dir", async () => {
    const root = createTempDir();
    const nested = join(root, "packages", "ui", "src");
    mkdirSync(nested, { recursive: true });
    writeFileSync(
      join(root, ".tzonebeautiful.json"),
      JSON.stringify({
        tabWidth: 4,
        overrides: [{ files: ["*.tsx"], options: { tabWidth: 2 } }]
      }),
      "utf8"
    );

    const loader = new ConfigLoader();
    const res = await loader.resolveConfig({
      filePath: join(nested, "Card.tsx"),
      workspaceRoot: root
    });
    expect(res.config.tabWidth).toBe(2);
  });

  it("rejects unknown keys, invalid enums, and out-of-range numbers with ConfigValidationError", () => {
    expect(() => validateConfig({ unknownOption: true })).toThrow(ConfigValidationError);
    expect(() => validateConfig({ tabWidth: 99 })).toThrow(ConfigValidationError);
    expect(() => validateConfig({ printWidth: 10 })).toThrow(ConfigValidationError);
    expect(() => validateConfig({ maxBlankLines: 9 })).toThrow(ConfigValidationError);
    expect(() => validateConfig({ quotes: "backtick" })).toThrow(ConfigValidationError);
    expect(() => validateConfig({ lineBreaks: { jsxElement: "bogus" } })).toThrow(
      ConfigValidationError
    );
    expect(() => validateConfig({ autoQuoteMode: "invalid" })).toThrow(ConfigValidationError);
    expect(() => validateConfig({ htmlQuotes: "backtick" })).toThrow(ConfigValidationError);
    expect(() => validateConfig({ quoteProps: "always" })).toThrow(ConfigValidationError);
    expect(() => validateConfig({ operatorPosition: "middle" })).toThrow(ConfigValidationError);
  });

  it("exposes v0.2.0 quote and formatting options defaults and validates valid enums", () => {
    expect(BUILT_IN_DEFAULTS).toMatchObject({
      quotes: "double",
      jsxQuotes: "double",
      htmlQuotes: "double",
      autoQuoteMode: "file",
      quoteProps: "preserve",
      operatorPosition: "end"
    });

    const parsed = validateConfig({
      quotes: "auto",
      jsxQuotes: "auto",
      htmlQuotes: "auto",
      autoQuoteMode: "project-follow",
      quoteProps: "consistent",
      operatorPosition: "start"
    });

    expect(parsed).toEqual({
      quotes: "auto",
      jsxQuotes: "auto",
      htmlQuotes: "auto",
      autoQuoteMode: "project-follow",
      quoteProps: "consistent",
      operatorPosition: "start"
    });
  });

  it("invalidates config cache when invalidateCache is called", async () => {
    const root = createTempDir();
    const cfgPath = join(root, ".tzonebeautiful.json");
    writeFileSync(cfgPath, JSON.stringify({ tabWidth: 2 }), "utf8");

    const loader = new ConfigLoader();
    const first = await loader.resolveConfig({
      filePath: join(root, "a.ts"),
      workspaceRoot: root
    });
    expect(first.config.tabWidth).toBe(2);

    writeFileSync(cfgPath, JSON.stringify({ tabWidth: 6 }), "utf8");
    loader.invalidateCache(cfgPath);

    const second = await loader.resolveConfig({
      filePath: join(root, "a.ts"),
      workspaceRoot: root
    });
    expect(second.config.tabWidth).toBe(6);
  });

  it("resolves .tzonebeautifulignore, explicitIgnorePath, and nested .gitignore across Windows/POSIX paths", async () => {
    const root = createTempDir();
    const sub = join(root, "sub", "deep");
    mkdirSync(sub, { recursive: true });

    writeFileSync(join(root, ".tzonebeautifulignore"), "generated/\n*.min.js\n", "utf8");
    writeFileSync(join(root, "sub", ".gitignore"), "dist/\n", "utf8");

    const resolver = new IgnoreResolver();
    expect(
      await resolver.isIgnored(join(root, "generated", "file.ts"), { workspaceRoot: root })
    ).toBe(true);
    expect(
      await resolver.isIgnored(join(sub, "bundle.min.js"), { workspaceRoot: root })
    ).toBe(true);
    expect(
      await resolver.isIgnored(join(sub, "index.ts"), { workspaceRoot: root })
    ).toBe(false);

    // .gitignore only honored when includeGitIgnore: true
    expect(
      await resolver.isIgnored(join(root, "sub", "dist", "out.js"), {
        workspaceRoot: root,
        includeGitIgnore: false
      })
    ).toBe(false);
    expect(
      await resolver.isIgnored(join(root, "sub", "dist", "out.js"), {
        workspaceRoot: root,
        includeGitIgnore: true
      })
    ).toBe(true);

    // explicitIgnorePath
    const altIgnore = join(root, "custom.ignore");
    writeFileSync(altIgnore, "special.ts\n", "utf8");
    expect(
      await resolver.isIgnored(join(root, "special.ts"), {
        workspaceRoot: root,
        explicitIgnorePath: altIgnore
      })
    ).toBe(true);

    // Negation patterns across .gitignore and .tzonebeautifulignore + ..foo.ts filename
    writeFileSync(join(root, ".gitignore"), "*.gen.ts\n", "utf8");
    writeFileSync(join(root, ".tzonebeautifulignore"), "generated/\n*.min.js\n!keep.gen.ts\n", "utf8");
    resolver.invalidateCache();
    expect(
      await resolver.isIgnored(join(root, "keep.gen.ts"), {
        workspaceRoot: root,
        includeGitIgnore: true
      })
    ).toBe(false);
    expect(
      await resolver.isIgnored(join(root, "..foo.ts"), {
        workspaceRoot: root,
        includeGitIgnore: true
      })
    ).toBe(false);
  });

  it("handles UTF-8 BOM in .tzonebeautiful.jsonc, ..foo paths, and backslash override globs", async () => {
    const root = createTempDir();
    mkdirSync(join(root, "src"), { recursive: true });
    writeFileSync(
      join(root, ".tzonebeautiful.jsonc"),
      `\uFEFF{\n  // BOM + comment\n  "tabWidth": 2,\n  "overrides": [{ "files": ["src\\\\*.ts"], "options": { "tabWidth": 6 } }]\n}\n`,
      "utf8"
    );
    const loader = new ConfigLoader();
    const res = await loader.resolveConfig({
      filePath: join(root, "src", "..foo.ts"),
      workspaceRoot: root
    });
    expect(res.source).toBe("project");
    expect(res.config.tabWidth).toBe(6);
  });
});

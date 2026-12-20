import { access, readFile, stat } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import * as jsoncModule from "jsonc-parser";
import type { ParseError } from "jsonc-parser";
const defaultExport = Reflect.get(jsoncModule as object, "default") as
  | typeof jsoncModule
  | undefined;
const parseJsonc = jsoncModule.parse ?? defaultExport?.parse ?? jsoncModule.parse;
import picomatch from "picomatch";
import { BUILT_IN_DEFAULTS, DEFAULT_LINE_BREAKS } from "./defaults.js";
import { EditorConfigResolver } from "./editorconfig.js";
import type {
  ConfigOverrideOptions,
  EditorFormattingFallback,
  ResolvedConfig,
  ZoneBeautifulConfig
} from "./types.js";
import { ConfigValidationError, validateConfig, validatePartialFormattingOptions } from "./validator.js";

const CONFIG_FILENAMES = [".tzonebeautiful.json", ".tzonebeautiful.jsonc"] as const;

interface CachedConfigEntry {
  readonly mtimeMs: number;
  readonly parsed: Partial<ZoneBeautifulConfig>;
}

export interface ResolveConfigOptions {
  readonly filePath?: string | undefined;
  readonly workspaceRoot?: string | undefined;
  readonly explicitConfigPath?: string | undefined;
  readonly editorFormatting?: EditorFormattingFallback | undefined;
}

export interface ResolveConfigResult {
  readonly config: ResolvedConfig;
  readonly source: "explicit" | "project" | "editor" | "editorconfig" | "defaults";
  readonly configFilePath?: string;
}

function toPosixPath(p: string): string {
  return p.replaceAll("\\", "/");
}

function mergeConfig(base: ResolvedConfig, patch: ConfigOverrideOptions): ResolvedConfig {
  return {
    ...base,
    ...patch,
    lineBreaks: {
      ...base.lineBreaks,
      ...(patch.lineBreaks ?? {})
    }
  };
}

function isWithinOrEqual(dir: string, root: string): boolean {
  const rel = relative(resolve(root), resolve(dir));
  return (
    rel === "" ||
    (!isAbsolute(rel) && rel !== ".." && !rel.startsWith("../") && !rel.startsWith("..\\"))
  );
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function findNearestConfigFile(startDir: string, workspaceRoot?: string): Promise<string | undefined> {
  let current = resolve(startDir);
  const boundary = workspaceRoot !== undefined ? resolve(workspaceRoot) : undefined;

  while (true) {
    if (boundary !== undefined && !isWithinOrEqual(current, boundary)) {
      return undefined;
    }
    for (const filename of CONFIG_FILENAMES) {
      const candidate = join(current, filename);
      if (await fileExists(candidate)) {
        return candidate;
      }
    }
    if (boundary !== undefined && current === boundary) {
      return undefined;
    }
    const parent = dirname(current);
    if (parent === current) {
      return undefined;
    }
    current = parent;
  }
}

export class ConfigLoader {
  private readonly cache = new Map<string, CachedConfigEntry>();
  private readonly editorConfigResolver = new EditorConfigResolver();

  invalidateCache(filePath?: string): void {
    if (filePath === undefined) {
      this.cache.clear();
      this.editorConfigResolver.invalidateCache();
      return;
    }
    const normalized = resolve(filePath);
    this.cache.delete(normalized);
    this.editorConfigResolver.invalidateCache(normalized);
  }

  private async loadConfigFile(configPath: string): Promise<Partial<ZoneBeautifulConfig>> {
    const absPath = resolve(configPath);
    let stats: Awaited<ReturnType<typeof stat>>;
    try {
      stats = await stat(absPath);
    } catch (err) {
      throw new ConfigValidationError(
        `Unable to read configuration file "${absPath}": ${(err as Error).message}`
      );
    }

    const cached = this.cache.get(absPath);
    if (cached && cached.mtimeMs === stats.mtimeMs) {
      return cached.parsed;
    }

    let rawText: string;
    try {
      rawText = (await readFile(absPath, "utf8")).replace(/^\uFEFF/, "");
    } catch (err) {
      throw new ConfigValidationError(
        `Unable to read configuration file "${absPath}": ${(err as Error).message}`
      );
    }
    const parseErrors: ParseError[] = [];
    const parsedJson: unknown = parseJsonc(rawText, parseErrors, {
      allowTrailingComma: true,
      disallowComments: false
    });
    if (parseErrors.length > 0) {
      const firstErr = parseErrors[0]!;
      throw new ConfigValidationError(
        `Malformed JSON/JSONC in "${absPath}" at offset ${firstErr.offset}.`
      );
    }

    const validated = validateConfig(parsedJson);
    this.cache.set(absPath, { mtimeMs: stats.mtimeMs, parsed: validated });
    return validated;
  }

  async resolveConfig(opts: ResolveConfigOptions): Promise<ResolveConfigResult> {
    const filePath = opts.filePath;
    let selectedConfigPath: string | undefined;
    let source: ResolveConfigResult["source"] = "defaults";

    if (opts.explicitConfigPath !== undefined && opts.explicitConfigPath.length > 0) {
      selectedConfigPath = resolve(opts.explicitConfigPath);
      source = "explicit";
    } else if (filePath !== undefined && filePath.length > 0) {
      const discovered = await findNearestConfigFile(dirname(resolve(filePath)), opts.workspaceRoot);
      if (discovered !== undefined) {
        selectedConfigPath = discovered;
        source = "project";
      }
    }

    if (selectedConfigPath !== undefined) {
      const projectCfg = await this.loadConfigFile(selectedConfigPath);
      const { overrides, ...topLevel } = projectCfg;
      let resolved: ResolvedConfig = mergeConfig(
        { ...BUILT_IN_DEFAULTS, lineBreaks: { ...DEFAULT_LINE_BREAKS } },
        topLevel
      );

      if (overrides && overrides.length > 0 && filePath !== undefined) {
        const configDir = dirname(selectedConfigPath);
        const relPath = toPosixPath(relative(configDir, resolve(filePath)));
        for (const rule of overrides) {
          const matched = rule.files.some((pattern) => {
            const posixPattern = toPosixPath(pattern);
            const matcher = picomatch(posixPattern, {
              matchBase: !posixPattern.includes("/"),
              dot: true
            });
            return matcher(relPath);
          });
          if (matched) {
            resolved = mergeConfig(resolved, rule.options);
          }
        }
      }

      return {
        config: resolved,
        source,
        configFilePath: selectedConfigPath
      };
    }

    let base: ResolvedConfig = { ...BUILT_IN_DEFAULTS, lineBreaks: { ...DEFAULT_LINE_BREAKS } };
    let ecResult: Awaited<ReturnType<EditorConfigResolver["resolve"]>> | undefined;
    if (filePath !== undefined && filePath.length > 0) {
      ecResult = await this.editorConfigResolver.resolve(filePath, opts.workspaceRoot);
      if (ecResult.found) {
        base = mergeConfig(base, ecResult.options);
      }
    }

    if (opts.editorFormatting !== undefined) {
      const validatedEditor = validatePartialFormattingOptions(
        opts.editorFormatting,
        "theZoneBeautiful"
      );
      const hasAnyEditorKeys = Object.keys(validatedEditor).length > 0;
      const resolved = mergeConfig(base, validatedEditor);
      if (hasAnyEditorKeys) {
        return {
          config: resolved,
          source: "editor"
        };
      }
      if (ecResult?.found) {
        return {
          config: resolved,
          source: "editorconfig",
          ...(ecResult.configFilePath !== undefined
            ? { configFilePath: ecResult.configFilePath }
            : {})
        };
      }
      return {
        config: resolved,
        source: "defaults"
      };
    }

    if (ecResult?.found) {
      return {
        config: base,
        source: "editorconfig",
        ...(ecResult.configFilePath !== undefined
          ? { configFilePath: ecResult.configFilePath }
          : {})
      };
    }

    return {
      config: base,
      source: "defaults"
    };
  }
}

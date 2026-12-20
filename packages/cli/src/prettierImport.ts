import { existsSync, readFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import * as jsoncModule from "jsonc-parser";
import type { ParseError } from "jsonc-parser";
import {
  createStarterConfig,
  validateConfig,
  type ZoneBeautifulConfig
} from "@the-zone-beautiful/core";

const defaultExport = Reflect.get(jsoncModule as object, "default") as
  | typeof jsoncModule
  | undefined;
const parseJsonc = jsoncModule.parse ?? defaultExport?.parse ?? jsoncModule.parse;

const PRETTIER_CANDIDATES = [
  ".prettierrc.json",
  ".prettierrc.jsonc",
  ".prettierrc"
] as const;

export type ImportPrettierResult =
  | {
      readonly ok: true;
      readonly sourcePath: string;
      readonly config: ZoneBeautifulConfig;
      readonly warnings: readonly string[];
    }
  | { readonly ok: false; readonly message: string };

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function mapPrettierObject(
  raw: Record<string, unknown>,
  warnings: string[]
): Partial<ZoneBeautifulConfig> {
  const out: Partial<ZoneBeautifulConfig> = {};

  for (const [key, val] of Object.entries(raw)) {
    switch (key) {
      case "$schema":
        break;
      case "tabWidth":
        if (typeof val === "number" && Number.isInteger(val) && val >= 1 && val <= 16) {
          out.tabWidth = val;
        } else {
          warnings.push(`Skipped invalid tabWidth (${String(val)}).`);
        }
        break;
      case "useTabs":
        if (typeof val === "boolean") out.useTabs = val;
        else warnings.push(`Skipped invalid useTabs (${String(val)}).`);
        break;
      case "printWidth":
        if (typeof val === "number" && Number.isInteger(val)) {
          if (val >= 40 && val <= 300) {
            out.printWidth = val;
          } else {
            warnings.push(`Clamped printWidth (${val}) to supported range 40..300.`);
            out.printWidth = Math.max(40, Math.min(300, val));
          }
        } else {
          warnings.push(`Skipped invalid printWidth (${String(val)}).`);
        }
        break;
      case "endOfLine":
        if (val === "lf" || val === "crlf" || val === "auto") {
          out.endOfLine = val;
        } else {
          warnings.push(`Unsupported endOfLine "${String(val)}" (skipped).`);
        }
        break;
      case "singleQuote":
        if (typeof val === "boolean") {
          out.quotes = val ? "single" : "double";
        }
        break;
      case "jsxSingleQuote":
        if (typeof val === "boolean") {
          out.jsxQuotes = val ? "single" : "double";
        }
        break;
      case "quoteProps":
        if (val === "as-needed" || val === "consistent" || val === "preserve") {
          out.quoteProps = val;
        } else {
          warnings.push(`Unsupported quoteProps "${String(val)}" (skipped).`);
        }
        break;
      case "semi":
        if (typeof val === "boolean") {
          out.semicolons = val ? "insert" : "remove";
        }
        break;
      case "trailingComma":
        if (val === "all" || val === "es5" || val === "none") {
          out.trailingComma = val;
        } else {
          warnings.push(`Unsupported trailingComma "${String(val)}" (skipped).`);
        }
        break;
      case "bracketSpacing":
        if (typeof val === "boolean") out.bracketSpacing = val;
        break;
      case "bracketSameLine":
        if (typeof val === "boolean") out.bracketSameLine = val;
        break;
      case "singleAttributePerLine":
        if (typeof val === "boolean") out.singleAttributePerLine = val;
        break;
      case "arrowParens":
        if (val === "always" || val === "avoid") {
          out.arrowParens = val;
        }
        break;
      case "htmlWhitespaceSensitivity":
        if (val === "css" || val === "strict" || val === "ignore") {
          out.htmlWhitespaceSensitivity = val;
        }
        break;
      case "experimentalOperatorPosition":
        if (val === "end" || val === "start") {
          out.operatorPosition = val;
        }
        break;
      case "overrides":
        if (Array.isArray(val)) {
          const mappedOverrides = [];
          for (const rule of val) {
            if (!isPlainObject(rule)) continue;
            const rawFiles = Array.isArray(rule["files"])
              ? rule["files"]
              : typeof rule["files"] === "string"
                ? [rule["files"]]
                : [];
            const files = rawFiles.filter(
              (f): f is string => typeof f === "string" && f.length > 0
            );
            if (files.length === 0 || !isPlainObject(rule["options"])) continue;
            const opts = mapPrettierObject(rule["options"], warnings);
            if (Object.keys(opts).length > 0) {
              const { overrides: _ignored, ...safeOpts } = opts;
              mappedOverrides.push({ files, options: safeOpts });
            }
          }
          if (mappedOverrides.length > 0) {
            out.overrides = mappedOverrides;
          }
        }
        break;
      default:
        warnings.push(`Ignored unsupported option "${key}".`);
        break;
    }
  }

  return out;
}

export function importPrettierConfig(cwd: string, explicitPath?: string): ImportPrettierResult {
  let targetPath: string | undefined;
  let fromPackageJson = false;

  if (explicitPath !== undefined && explicitPath.length > 0) {
    const resolved = resolve(cwd, explicitPath);
    if (!existsSync(resolved)) {
      return {
        ok: false,
        message: `Prettier config file not found at ${resolved}.`
      };
    }
    targetPath = resolved;
    fromPackageJson = basename(resolved).toLowerCase() === "package.json";
  } else {
    for (const candidate of PRETTIER_CANDIDATES) {
      const full = join(cwd, candidate);
      if (existsSync(full)) {
        targetPath = full;
        break;
      }
    }
    if (!targetPath) {
      const pkgPath = join(cwd, "package.json");
      if (existsSync(pkgPath)) {
        targetPath = pkgPath;
        fromPackageJson = true;
      }
    }
  }

  if (!targetPath) {
    return {
      ok: false,
      message:
        "No JSON/JSONC Prettier configuration found in cwd (.prettierrc, .prettierrc.json, .prettierrc.jsonc, or package.json#prettier)."
    };
  }

  const lower = targetPath.toLowerCase();
  if (
    lower.endsWith(".js") ||
    lower.endsWith(".cjs") ||
    lower.endsWith(".mjs") ||
    lower.endsWith(".ts") ||
    lower.endsWith(".yml") ||
    lower.endsWith(".yaml")
  ) {
    return {
      ok: false,
      message: `Only static JSON/JSONC Prettier configs can be imported safely (got ${targetPath}).`
    };
  }

  let rawText: string;
  try {
    rawText = readFileSync(targetPath, "utf8").replace(/^\uFEFF/, "");
  } catch (error) {
    return {
      ok: false,
      message: `Unable to read ${targetPath}: ${(error as Error).message}`
    };
  }

  const parseErrors: ParseError[] = [];
  const parsed: unknown = parseJsonc(rawText, parseErrors, {
    allowTrailingComma: true,
    disallowComments: false
  });
  if (parseErrors.length > 0) {
    return {
      ok: false,
      message: `Failed to parse JSON/JSONC in ${targetPath} at offset ${parseErrors[0]!.offset}.`
    };
  }

  if (!isPlainObject(parsed)) {
    return {
      ok: false,
      message: `Expected a JSON object in ${targetPath}.`
    };
  }

  let sourceObj = parsed;
  if (fromPackageJson) {
    const nested = parsed["prettier"];
    if (nested === undefined) {
      return {
        ok: false,
        message: `No "prettier" field found in ${targetPath}.`
      };
    }
    if (!isPlainObject(nested)) {
      return {
        ok: false,
        message: `Expected "prettier" field in ${targetPath} to be a JSON object.`
      };
    }
    sourceObj = nested;
  }

  const warnings: string[] = [];
  const mapped = mapPrettierObject(sourceObj, warnings);
  const validated = validateConfig(mapped);
  const base = createStarterConfig();
  const merged: ZoneBeautifulConfig = {
    ...base,
    ...validated,
    lineBreaks: {
      ...base.lineBreaks,
      ...(validated.lineBreaks ?? {})
    }
  };

  return {
    ok: true,
    sourcePath: targetPath,
    config: merged,
    warnings
  };
}

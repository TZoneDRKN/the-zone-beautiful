import type {
  ConfigOverrideOptions,
  ConfigOverrideRule,
  LineBreaksConfig,
  ZoneBeautifulConfig
} from "./types.js";

export class ConfigValidationError extends Error {
  readonly code = "CONFIG_ERROR" as const;

  constructor(message: string) {
    super(message);
    this.name = "ConfigValidationError";
  }
}

const LINE_BREAK_MODES = new Set(["preserve", "collapse", "expand"]);
const LINE_BREAK_KEYS = new Set<keyof LineBreaksConfig>([
  "jsxElement",
  "jsxAttributes",
  "objectLiteral",
  "arrayLiteral",
  "functionParams",
  "callArgs",
  "methodChains",
  "imports",
  "ternary",
  "htmlElements",
  "htmlAttributes",
  "cssRules"
]);

const FORMATTING_OPTION_KEYS = new Set([
  "tabWidth",
  "useTabs",
  "printWidth",
  "endOfLine",
  "quotes",
  "jsxQuotes",
  "htmlQuotes",
  "autoQuoteMode",
  "quoteProps",
  "operatorPosition",
  "semicolons",
  "trailingComma",
  "bracketSpacing",
  "bracketSameLine",
  "singleAttributePerLine",
  "arrowParens",
  "placeOpenBraceOnNewLine",
  "alignObjectProperties",
  "returnParentheses",
  "htmlWhitespaceSensitivity",
  "maxBlankLines",
  "preserveEdgeBlankLines",
  "sortImports",
  "sortImportsPastStyles",
  "trimTrailingWhitespace",
  "insertFinalNewline",
  "lineBreaks"
]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function assertBoolean(val: unknown, key: string): boolean {
  if (typeof val !== "boolean") {
    throw new ConfigValidationError(`Option "${key}" must be a boolean.`);
  }
  return val;
}

function assertIntInRange(val: unknown, key: string, min: number, max: number): number {
  if (typeof val !== "number" || !Number.isInteger(val) || val < min || val > max) {
    throw new ConfigValidationError(`Option "${key}" must be an integer between ${min} and ${max}.`);
  }
  return val;
}

function assertEnum<T extends string>(val: unknown, key: string, allowed: readonly T[]): T {
  if (typeof val !== "string" || !(allowed as readonly string[]).includes(val)) {
    throw new ConfigValidationError(
      `Option "${key}" must be one of: ${allowed.map((x) => `"${x}"`).join(", ")}.`
    );
  }
  return val as T;
}

function validateLineBreaks(raw: unknown, prefix: string): Partial<LineBreaksConfig> {
  if (!isPlainObject(raw)) {
    throw new ConfigValidationError(`Option "${prefix}" must be an object.`);
  }
  const out: Partial<LineBreaksConfig> = {};
  for (const [key, val] of Object.entries(raw)) {
    if (!LINE_BREAK_KEYS.has(key as keyof LineBreaksConfig)) {
      throw new ConfigValidationError(`Unknown lineBreaks option "${prefix}.${key}".`);
    }
    if (typeof val !== "string" || !LINE_BREAK_MODES.has(val)) {
      throw new ConfigValidationError(
        `Option "${prefix}.${key}" must be "preserve", "collapse", or "expand".`
      );
    }
    out[key as keyof LineBreaksConfig] = val as LineBreaksConfig[keyof LineBreaksConfig];
  }
  return out;
}

export function validatePartialFormattingOptions(
  raw: unknown,
  prefix = "options"
): ConfigOverrideOptions {
  if (!isPlainObject(raw)) {
    throw new ConfigValidationError(`Configuration "${prefix}" must be a JSON object.`);
  }
  const out: ConfigOverrideOptions = {};
  for (const [key, val] of Object.entries(raw)) {
    if (!FORMATTING_OPTION_KEYS.has(key)) {
      throw new ConfigValidationError(`Unknown configuration option "${key}".`);
    }
    switch (key) {
      case "tabWidth":
        out.tabWidth = assertIntInRange(val, key, 1, 16);
        break;
      case "useTabs":
        out.useTabs = assertBoolean(val, key);
        break;
      case "printWidth":
        out.printWidth = assertIntInRange(val, key, 40, 300);
        break;
      case "endOfLine":
        out.endOfLine = assertEnum(val, key, ["lf", "crlf", "auto"]);
        break;
      case "quotes":
        out.quotes = assertEnum(val, key, ["double", "single", "preserve", "auto"]);
        break;
      case "jsxQuotes":
        out.jsxQuotes = assertEnum(val, key, ["double", "single", "preserve", "auto"]);
        break;
      case "htmlQuotes":
        out.htmlQuotes = assertEnum(val, key, ["double", "single", "preserve", "auto"]);
        break;
      case "autoQuoteMode":
        out.autoQuoteMode = assertEnum(val, key, ["file", "project-majority", "project-follow"]);
        break;
      case "quoteProps":
        out.quoteProps = assertEnum(val, key, ["preserve", "as-needed", "consistent"]);
        break;
      case "operatorPosition":
        out.operatorPosition = assertEnum(val, key, ["end", "start"]);
        break;
      case "semicolons":
        out.semicolons = assertEnum(val, key, ["insert", "remove", "preserve"]);
        break;
      case "trailingComma":
        out.trailingComma = assertEnum(val, key, ["all", "es5", "none", "preserve"]);
        break;
      case "bracketSpacing":
        out.bracketSpacing = assertBoolean(val, key);
        break;
      case "bracketSameLine":
        out.bracketSameLine = assertBoolean(val, key);
        break;
      case "singleAttributePerLine":
        out.singleAttributePerLine = assertBoolean(val, key);
        break;
      case "arrowParens":
        out.arrowParens = assertEnum(val, key, ["always", "avoid", "preserve"]);
        break;
      case "placeOpenBraceOnNewLine":
        out.placeOpenBraceOnNewLine = assertBoolean(val, key);
        break;
      case "alignObjectProperties":
        out.alignObjectProperties = assertEnum(val, key, ["none", "colon", "value"]);
        break;
      case "returnParentheses":
        out.returnParentheses = assertEnum(val, key, ["auto", "always", "omit-single-root"]);
        break;
      case "htmlWhitespaceSensitivity":
        out.htmlWhitespaceSensitivity = assertEnum(val, key, ["css", "strict", "ignore"]);
        break;
      case "maxBlankLines":
        out.maxBlankLines = assertIntInRange(val, key, 0, 5);
        break;
      case "preserveEdgeBlankLines":
        out.preserveEdgeBlankLines = assertBoolean(val, key);
        break;
      case "sortImports":
        out.sortImports = assertBoolean(val, key);
        break;
      case "sortImportsPastStyles":
        out.sortImportsPastStyles = assertBoolean(val, key);
        break;
      case "trimTrailingWhitespace":
        out.trimTrailingWhitespace = assertBoolean(val, key);
        break;
      case "insertFinalNewline":
        out.insertFinalNewline = assertBoolean(val, key);
        break;
      case "lineBreaks":
        out.lineBreaks = validateLineBreaks(val, `${prefix}.lineBreaks`);
        break;
    }
  }
  return out;
}

/** Validates a raw parsed config object, throwing ConfigValidationError on invalid keys or values. */
export function validateConfig(raw: unknown): Partial<ZoneBeautifulConfig> {
  if (!isPlainObject(raw)) {
    throw new ConfigValidationError("Configuration root must be a JSON object.");
  }

  const copy: Record<string, unknown> = { ...raw };
  delete copy["$schema"];
  const rawOverrides = copy["overrides"];
  delete copy["overrides"];

  const validated: Partial<ZoneBeautifulConfig> = {
    ...(validatePartialFormattingOptions(copy, "config") as Partial<ZoneBeautifulConfig>)
  };

  if (rawOverrides !== undefined) {
    if (!Array.isArray(rawOverrides)) {
      throw new ConfigValidationError('Option "overrides" must be an array.');
    }
    const overrides: ConfigOverrideRule[] = [];
    for (let i = 0; i < rawOverrides.length; i++) {
      const rule = rawOverrides[i];
      if (!isPlainObject(rule)) {
        throw new ConfigValidationError(`"overrides[${i}]" must be an object.`);
      }
      for (const k of Object.keys(rule)) {
        if (k !== "files" && k !== "options") {
          throw new ConfigValidationError(`Unknown key "${k}" in overrides[${i}].`);
        }
      }
      const files = rule["files"];
      if (
        !Array.isArray(files) ||
        files.length === 0 ||
        files.some((f) => typeof f !== "string" || f.length === 0)
      ) {
        throw new ConfigValidationError(
          `"overrides[${i}].files" must be a non-empty array of strings.`
        );
      }
      overrides.push({
        files: files as string[],
        options: validatePartialFormattingOptions(rule["options"], `overrides[${i}].options`)
      });
    }
    validated.overrides = overrides;
  }

  return validated;
}

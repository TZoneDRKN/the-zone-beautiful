import { isAbsolute, resolve } from "node:path";
import {
  BUILT_IN_DEFAULTS,
  type ConfigLoader,
  type ConfigOverrideOptions,
  type IgnoreResolver,
  type LineBreakMode,
  type LineBreaksConfig,
  type ResolvedConfig,
  type ZoneBeautifulConfig
} from "@the-zone-beautiful/core";

export interface OperationalSettings {
  readonly enable: boolean;
  readonly debugLogs: boolean;
  readonly configPath?: string;
  readonly ignorePath?: string;
}

export interface VsCodeConfigInspectResult<T> {
  readonly globalValue?: T | undefined;
  readonly workspaceValue?: T | undefined;
  readonly workspaceFolderValue?: T | undefined;
  readonly globalLanguageValue?: T | undefined;
  readonly workspaceLanguageValue?: T | undefined;
  readonly workspaceFolderLanguageValue?: T | undefined;
}

export interface VsCodeConfigLike {
  get<T>(section: string, defaultValue?: T): T | undefined;
  inspect?<T>(section: string): VsCodeConfigInspectResult<T> | undefined;
}

const TOP_LEVEL_FORMATTING_KEYS = [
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
  "insertFinalNewline"
] as const satisfies readonly (keyof Omit<ZoneBeautifulConfig, "lineBreaks" | "overrides">)[];

const LINE_BREAK_KEYS = [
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
] as const satisfies readonly (keyof LineBreaksConfig)[];

function resolveSettingPath(rawPath: string | undefined, workspaceFolderFsPath?: string): string | undefined {
  if (!rawPath) {
    return undefined;
  }
  const trimmed = rawPath.trim();
  if (trimmed.length === 0) {
    return undefined;
  }
  if (isAbsolute(trimmed)) {
    return trimmed;
  }
  return workspaceFolderFsPath ? resolve(workspaceFolderFsPath, trimmed) : resolve(trimmed);
}

export function readOperationalSettings(
  workspaceConfig: VsCodeConfigLike,
  workspaceFolderFsPath?: string
): OperationalSettings {
  const enable = workspaceConfig.get<boolean>("enable", true) ?? true;
  const debugLogs = workspaceConfig.get<boolean>("debugLogs", false) ?? false;
  const configPath = resolveSettingPath(
    workspaceConfig.get<string>("configPath", ""),
    workspaceFolderFsPath
  );
  const ignorePath = resolveSettingPath(
    workspaceConfig.get<string>("ignorePath", ""),
    workspaceFolderFsPath
  );

  return {
    enable,
    debugLogs,
    ...(configPath !== undefined ? { configPath } : {}),
    ...(ignorePath !== undefined ? { ignorePath } : {})
  };
}

function readConfiguredValue<T>(workspaceConfig: VsCodeConfigLike, key: string): T | undefined {
  if (typeof workspaceConfig.inspect === "function") {
    const inspected = workspaceConfig.inspect<T>(key);
    if (inspected) {
      if (inspected.workspaceFolderLanguageValue !== undefined) {
        return inspected.workspaceFolderLanguageValue;
      }
      if (inspected.workspaceLanguageValue !== undefined) return inspected.workspaceLanguageValue;
      if (inspected.globalLanguageValue !== undefined) return inspected.globalLanguageValue;
      if (inspected.workspaceFolderValue !== undefined) return inspected.workspaceFolderValue;
      if (inspected.workspaceValue !== undefined) return inspected.workspaceValue;
      if (inspected.globalValue !== undefined) return inspected.globalValue;
      return undefined;
    }
  }
  return workspaceConfig.get<T>(key);
}

export function readEditorFormattingSettings(
  workspaceConfig: VsCodeConfigLike
): ConfigOverrideOptions {
  const out: Record<string, unknown> = {};

  for (const key of TOP_LEVEL_FORMATTING_KEYS) {
    const val = readConfiguredValue(workspaceConfig, key);
    if (val !== undefined) {
      out[key] = val;
    }
  }

  const lineBreaksNested = readConfiguredValue<Partial<LineBreaksConfig>>(
    workspaceConfig,
    "lineBreaks"
  );
  const lineBreaksOut: Partial<Record<keyof LineBreaksConfig, LineBreakMode>> = {
    ...(lineBreaksNested ?? {})
  };

  for (const lbKey of LINE_BREAK_KEYS) {
    const dotted = readConfiguredValue<LineBreakMode>(workspaceConfig, `lineBreaks.${lbKey}`);
    if (dotted !== undefined) {
      lineBreaksOut[lbKey] = dotted;
    }
  }

  if (Object.keys(lineBreaksOut).length > 0) {
    out["lineBreaks"] = lineBreaksOut;
  }

  return out as ConfigOverrideOptions;
}

export async function resolveDocumentFormattingContext(opts: {
  readonly uriScheme: string;
  readonly fsPath?: string | undefined;
  readonly workspaceFolderFsPath?: string | undefined;
  readonly workspaceConfig: VsCodeConfigLike;
  readonly configLoader: ConfigLoader;
  readonly ignoreResolver: IgnoreResolver;
}): Promise<{
  readonly ignored: boolean;
  readonly config: ResolvedConfig;
  readonly source: "explicit" | "project" | "editor" | "editorconfig" | "defaults";
  readonly configFilePath?: string;
  readonly operational: OperationalSettings;
  readonly editorFormatting?: ConfigOverrideOptions;
}> {
  const operational = readOperationalSettings(opts.workspaceConfig, opts.workspaceFolderFsPath);

  if (opts.uriScheme === "file" && opts.fsPath) {
    const ignored = await opts.ignoreResolver.isIgnored(opts.fsPath, {
      workspaceRoot: opts.workspaceFolderFsPath,
      explicitIgnorePath: operational.ignorePath,
      includeGitIgnore: false
    });
    if (ignored) {
      return {
        ignored: true,
        config: BUILT_IN_DEFAULTS,
        source: "defaults",
        operational
      };
    }

    const editorFormatting = readEditorFormattingSettings(opts.workspaceConfig);
    const resolved = await opts.configLoader.resolveConfig({
      filePath: opts.fsPath,
      workspaceRoot: opts.workspaceFolderFsPath,
      explicitConfigPath: operational.configPath,
      editorFormatting
    });
    return {
      ignored: false,
      config: resolved.config,
      source: resolved.source,
      ...(resolved.configFilePath !== undefined ? { configFilePath: resolved.configFilePath } : {}),
      operational,
      editorFormatting
    };
  }

  const editorFormatting = readEditorFormattingSettings(opts.workspaceConfig);
  const resolved = await opts.configLoader.resolveConfig({
    explicitConfigPath: operational.configPath,
    editorFormatting
  });
  return {
    ignored: false,
    config: resolved.config,
    source: resolved.source,
    ...(resolved.configFilePath !== undefined ? { configFilePath: resolved.configFilePath } : {}),
    operational,
    editorFormatting
  };
}

import { access, readFile, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve } from "node:path";
import {
  ConfigLoader,
  formatDocument,
  FormatterRegistry,
  IgnoreResolver,
  ProjectQuoteScanner,
  type AutoQuoteHints,
  type FormatWarning,
  type ResolvedConfig
} from "@the-zone-beautiful/core";
import { jsLanguagePlugin } from "@the-zone-beautiful/lang-js";
import { webLanguagePlugins } from "@the-zone-beautiful/lang-web";
import { formatHelpText, parseCliArgs } from "./args.js";
import { discoverTargetFiles } from "./files.js";
import { writeStarterConfig } from "./init.js";

export interface CliIO {
  readonly cwd: string;
  readonly stdin: AsyncIterable<Buffer | string>;
  stdout(msg: string): void;
  stderr(msg: string): void;
}

const CONCURRENCY_LIMIT = 16;

function getCliVersion(): string {
  return typeof __CLI_VERSION__ !== "undefined" ? __CLI_VERSION__ : "0.0.0-dev";
}

export function createCliRegistry(): FormatterRegistry {
  const registry = new FormatterRegistry();
  registry.register(jsLanguagePlugin);
  for (const plugin of webLanguagePlugins) {
    registry.register(plugin);
  }
  return registry;
}

async function readAllStdin(stream: AsyncIterable<Buffer | string>): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function formatLocation(
  fileLabel: string,
  line?: number,
  column?: number
): string {
  if (line !== undefined && column !== undefined) {
    return `${fileLabel}:${line}:${column}`;
  }
  if (line !== undefined) {
    return `${fileLabel}:${line}`;
  }
  return fileLabel;
}

function emitWarnings(
  io: CliIO,
  fileLabel: string,
  warnings: readonly FormatWarning[] | undefined
): void {
  if (!warnings) {
    return;
  }
  for (const w of warnings) {
    const loc = formatLocation(fileLabel, w.line, w.column);
    io.stderr(`[WARN] ${loc} ${w.code}: ${w.message}\n`);
  }
}

function effectiveWorkspaceRoot(targetPath: string, cwd: string): string | undefined {
  const rel = relative(resolve(cwd), resolve(targetPath));
  if (
    rel === "" ||
    (!isAbsolute(rel) && rel !== ".." && !rel.startsWith("../") && !rel.startsWith("..\\"))
  ) {
    return cwd;
  }
  return undefined;
}

function toDisplayRelative(cwd: string, absPath: string): string {
  const rel = relative(cwd, absPath).replaceAll("\\", "/");
  return rel.length > 0 ? rel : absPath;
}

async function findGitAncestor(startDir: string): Promise<string | undefined> {
  let current = resolve(startDir);
  while (true) {
    try {
      await access(resolve(current, ".git"));
      return current;
    } catch {
      // Continue walking up to filesystem root
    }
    const parent = dirname(current);
    if (parent === current) {
      return undefined;
    }
    current = parent;
  }
}

function needsProjectQuoteScan(config: ResolvedConfig): boolean {
  if (config.autoQuoteMode === "file") {
    return false;
  }
  return config.quotes === "auto" || config.jsxQuotes === "auto" || config.htmlQuotes === "auto";
}

async function runInBatches<T, R>(
  items: readonly T[],
  batchSize: number,
  worker: (item: T) => Promise<R>
): Promise<R[]> {
  const results: R[] = [];
  for (let i = 0; i < items.length; i += batchSize) {
    const slice = items.slice(i, i + batchSize);
    const batchOut = await Promise.all(slice.map(worker));
    results.push(...batchOut);
  }
  return results;
}

export async function runCli(argv: readonly string[], io: CliIO): Promise<0 | 1 | 2> {
  const parsedArgs = parseCliArgs(argv);
  if (!parsedArgs.ok) {
    io.stderr(`[ERROR] ${parsedArgs.error}\n`);
    return 2;
  }

  const args = parsedArgs.args;
  if (args.mode === "help") {
    io.stdout(`${formatHelpText()}\n`);
    return 0;
  }

  if (args.mode === "version") {
    io.stdout(`${getCliVersion()}\n`);
    return 0;
  }

  if (args.mode === "init") {
    const initRes = await writeStarterConfig(io.cwd, args.force);
    if (!initRes.ok) {
      io.stderr(`[ERROR] ${initRes.message}\n`);
      return 2;
    }
    io.stdout(`Created ${initRes.path}\n`);
    return 0;
  }

  const registry = createCliRegistry();
  const configLoader = new ConfigLoader();
  const ignoreResolver = new IgnoreResolver();
  const quoteScanner = new ProjectQuoteScanner();
  const projectHintsPromises = new Map<string, Promise<AutoQuoteHints>>();
  const explicitConfigPath = args.configPath ? resolve(io.cwd, args.configPath) : undefined;

  const getAutoQuoteHintsForFile = async (
    config: ResolvedConfig,
    configSource: "explicit" | "project" | "editor" | "defaults",
    configFilePath: string | undefined,
    targetFilePath: string | undefined
  ): Promise<AutoQuoteHints | undefined> => {
    if (!needsProjectQuoteScan(config)) {
      return undefined;
    }
    const fallbackRoot = targetFilePath
      ? ((await findGitAncestor(dirname(targetFilePath))) ?? io.cwd)
      : io.cwd;
    const projectRoot =
      configSource === "project" && configFilePath ? dirname(configFilePath) : fallbackRoot;
    let pending = projectHintsPromises.get(projectRoot);
    if (!pending) {
      pending = quoteScanner.resolveProjectMajority({
        projectRoot,
        configLoader,
        ignoreResolver,
        explicitConfigPath
      });
      projectHintsPromises.set(projectRoot, pending);
    }
    return pending;
  };

  if (args.mode === "stdin") {
    const absTarget = resolve(io.cwd, args.stdinFilepath!);
    const wsRoot = effectiveWorkspaceRoot(absTarget, io.cwd);
    const source = await readAllStdin(io.stdin);
    const ignored = await ignoreResolver.isIgnored(absTarget, {
      workspaceRoot: wsRoot,
      includeGitIgnore: false
    });
    if (ignored) {
      io.stdout(source);
      return 0;
    }

    let resolvedConfig;
    try {
      resolvedConfig = await configLoader.resolveConfig({
        filePath: absTarget,
        workspaceRoot: wsRoot,
        explicitConfigPath
      });
    } catch (error) {
      io.stderr(`[ERROR] ${args.stdinFilepath} CONFIG_ERROR: ${(error as Error).message}\n`);
      return 2;
    }

    const autoQuoteHints = await getAutoQuoteHintsForFile(
      resolvedConfig.config,
      resolvedConfig.source,
      resolvedConfig.configFilePath,
      absTarget
    );
    const res = await formatDocument(registry, {
      source,
      filePath: absTarget,
      config: resolvedConfig.config,
      ...(autoQuoteHints !== undefined ? { autoQuoteHints } : {})
    });

    if (!res.ok) {
      const loc = formatLocation(args.stdinFilepath!, res.error.line, res.error.column);
      io.stderr(`[ERROR] ${loc} ${res.error.code}: ${res.error.message}\n`);
      return 2;
    }

    emitWarnings(io, args.stdinFilepath!, res.warnings);
    io.stdout(res.formatted);
    return 0;
  }

  if (args.patterns.length === 0) {
    io.stderr(`${formatHelpText()}\n`);
    return 2;
  }

  const discovery = await discoverTargetFiles(args.patterns, io.cwd, registry, ignoreResolver);
  if (discovery.unsupportedExplicit.length > 0) {
    for (const file of discovery.unsupportedExplicit) {
      io.stderr(`[ERROR] ${file} UNSUPPORTED_LANGUAGE: Unsupported file extension.\n`);
    }
    return 2;
  }

  if (discovery.files.length === 0) {
    io.stderr("[WARN] No matching supported files found.\n");
    return 0;
  }

  if (args.mode === "default") {
    const isSingleNonGlob =
      args.patterns.length === 1 &&
      discovery.files.length === 1 &&
      resolve(io.cwd, args.patterns[0]!) === discovery.files[0]!;

    if (!isSingleNonGlob) {
      io.stderr(
        "[ERROR] Multiple files matched. Specify --write (-w) to update files in place or --check (-c) to verify formatting.\n"
      );
      return 2;
    }

    const filePath = discovery.files[0]!;
    const rel = toDisplayRelative(io.cwd, filePath);
    let resolvedConfig;
    try {
      resolvedConfig = await configLoader.resolveConfig({
        filePath,
        workspaceRoot: effectiveWorkspaceRoot(filePath, io.cwd),
        explicitConfigPath
      });
    } catch (error) {
      io.stderr(`[ERROR] ${rel} CONFIG_ERROR: ${(error as Error).message}\n`);
      return 2;
    }

    const autoQuoteHints = await getAutoQuoteHintsForFile(
      resolvedConfig.config,
      resolvedConfig.source,
      resolvedConfig.configFilePath,
      filePath
    );
    let source: string;
    try {
      source = await readFile(filePath, "utf8");
    } catch (error) {
      io.stderr(`[ERROR] ${rel} IO_ERROR: ${(error as Error).message}\n`);
      return 2;
    }
    const res = await formatDocument(registry, {
      source,
      filePath,
      config: resolvedConfig.config,
      ...(autoQuoteHints !== undefined ? { autoQuoteHints } : {})
    });

    if (!res.ok) {
      const loc = formatLocation(rel, res.error.line, res.error.column);
      io.stderr(`[ERROR] ${loc} ${res.error.code}: ${res.error.message}\n`);
      return 2;
    }

    emitWarnings(io, rel, res.warnings);
    io.stdout(res.formatted);
    return 0;
  }

  // --write or --check across batches
  interface FileOutcome {
    readonly filePath: string;
    readonly relPath: string;
    readonly ok: boolean;
    readonly changed: boolean;
    readonly warnings?: readonly FormatWarning[] | undefined;
    readonly errorLine?: number | undefined;
    readonly errorColumn?: number | undefined;
    readonly errorCode?: string | undefined;
    readonly errorMessage?: string | undefined;
  }

  const outcomes = await runInBatches<string, FileOutcome>(
    discovery.files,
    CONCURRENCY_LIMIT,
    async (filePath) => {
      const relPath = toDisplayRelative(io.cwd, filePath);
      let resolvedConfig;
      try {
        resolvedConfig = await configLoader.resolveConfig({
          filePath,
          workspaceRoot: effectiveWorkspaceRoot(filePath, io.cwd),
          explicitConfigPath
        });
      } catch (error) {
        return {
          filePath,
          relPath,
          ok: false,
          changed: false,
          errorCode: "CONFIG_ERROR",
          errorMessage: (error as Error).message
        };
      }

      const autoQuoteHints = await getAutoQuoteHintsForFile(
        resolvedConfig.config,
        resolvedConfig.source,
        resolvedConfig.configFilePath,
        filePath
      );
      let source: string;
      try {
        source = await readFile(filePath, "utf8");
      } catch (error) {
        return {
          filePath,
          relPath,
          ok: false,
          changed: false,
          errorCode: "IO_ERROR",
          errorMessage: (error as Error).message
        };
      }
      const res = await formatDocument(registry, {
        source,
        filePath,
        config: resolvedConfig.config,
        ...(autoQuoteHints !== undefined ? { autoQuoteHints } : {})
      });

      if (!res.ok) {
        return {
          filePath,
          relPath,
          ok: false,
          changed: false,
          errorLine: res.error.line,
          errorColumn: res.error.column,
          errorCode: res.error.code,
          errorMessage: res.error.message
        };
      }

      if (args.mode === "write" && res.changed) {
        try {
          await writeFile(filePath, res.formatted, "utf8");
        } catch (error) {
          return {
            filePath,
            relPath,
            ok: false,
            changed: false,
            errorCode: "IO_ERROR",
            errorMessage: (error as Error).message
          };
        }
      }

      return {
        filePath,
        relPath,
        ok: true,
        changed: res.changed,
        ...(res.warnings ? { warnings: res.warnings } : {})
      };
    }
  );

  let hasFatalError = false;
  const dirtyPaths: string[] = [];

  for (const item of outcomes) {
    emitWarnings(io, item.relPath, item.warnings);
    if (!item.ok) {
      hasFatalError = true;
      const loc = formatLocation(item.relPath, item.errorLine, item.errorColumn);
      io.stderr(`[ERROR] ${loc} ${item.errorCode ?? "FORMAT_ERROR"}: ${item.errorMessage ?? ""}\n`);
    } else if (args.mode === "check" && item.changed) {
      dirtyPaths.push(item.relPath);
    }
  }

  if (hasFatalError) {
    return 2;
  }

  if (args.mode === "check" && dirtyPaths.length > 0) {
    for (const p of dirtyPaths.sort()) {
      io.stdout(`${p}\n`);
    }
    return 1;
  }

  return 0;
}

import { parseArgs } from "node:util";

export type CliMode = "write" | "check" | "stdin" | "init" | "default" | "help" | "version";

export interface ParsedCliArgs {
  readonly mode: CliMode;
  readonly patterns: readonly string[];
  readonly stdinFilepath?: string;
  readonly configPath?: string;
  readonly cache?: boolean;
  readonly cacheLocation?: string;
  readonly fromPrettier?: boolean;
  readonly fromPrettierPath?: string;
  readonly force: boolean;
}

export type ParseCliArgsResult =
  | { readonly ok: true; readonly args: ParsedCliArgs }
  | { readonly ok: false; readonly error: string };

export function formatHelpText(): string {
  return [
    "Usage: tzone-beautiful [options] [patterns...]",
    "",
    "Options:",
    "  -w, --write                  Rewrite formatted files in place",
    "  -c, --check                  Check if files are formatted (exit 1 if changes needed)",
    "      --stdin                  Read code from stdin (requires --stdin-filepath)",
    "      --stdin-filepath <path>  File path used to infer language and config for stdin",
    "      --config <path>          Explicit path to .tzonebeautiful.json",
    "      --cache                  Skip files unchanged since the last clean run",
    "      --cache-location <path>  Path to the cache file (default: .tzonebeautifulcache)",
    "      --init                   Create a starter .tzonebeautiful.json in cwd",
    "      --from-prettier [path]   With --init, migrate options from a JSON/JSONC Prettier config",
    "      --force                  Allow --init to overwrite an existing .tzonebeautiful.json",
    "  -v, --version                Print version",
    "  -h, --help                   Print help"
  ].join("\n");
}

export function parseCliArgs(argv: readonly string[]): ParseCliArgsResult {
  // Support both `--from-prettier` (auto-discover) and `--from-prettier <path>`
  let fromPrettier = false;
  let fromPrettierPath: string | undefined;
  const normalizedArgv: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i]!;
    if (token === "--from-prettier") {
      fromPrettier = true;
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("-")) {
        fromPrettierPath = next;
        i++;
      }
      continue;
    }
    if (token.startsWith("--from-prettier=")) {
      fromPrettier = true;
      fromPrettierPath = token.slice("--from-prettier=".length);
      continue;
    }
    normalizedArgv.push(token);
  }

  let values: {
    write?: boolean;
    check?: boolean;
    stdin?: boolean;
    "stdin-filepath"?: string;
    config?: string;
    cache?: boolean;
    "cache-location"?: string;
    init?: boolean;
    force?: boolean;
    version?: boolean;
    help?: boolean;
  };
  let positionals: string[];

  try {
    const parsed = parseArgs({
      args: normalizedArgv,
      allowPositionals: true,
      strict: true,
      options: {
        write: { type: "boolean", short: "w" },
        check: { type: "boolean", short: "c" },
        stdin: { type: "boolean" },
        "stdin-filepath": { type: "string" },
        config: { type: "string" },
        cache: { type: "boolean" },
        "cache-location": { type: "string" },
        init: { type: "boolean" },
        force: { type: "boolean" },
        version: { type: "boolean", short: "v" },
        help: { type: "boolean", short: "h" }
      }
    });
    values = parsed.values;
    positionals = parsed.positionals;
  } catch (error) {
    return { ok: false, error: (error as Error).message };
  }

  if (values.help) {
    return {
      ok: true,
      args: { mode: "help", patterns: [], force: false }
    };
  }

  if (values.version) {
    return {
      ok: true,
      args: { mode: "version", patterns: [], force: false }
    };
  }

  if (values.write && values.check) {
    return {
      ok: false,
      error: "Cannot pass both --write (-w) and --check (-c) at the same time."
    };
  }

  if (values.stdin && (values.write || values.check)) {
    return {
      ok: false,
      error: "Cannot combine --stdin with --write (-w) or --check (-c)."
    };
  }

  if (values.stdin && positionals.length > 0) {
    return {
      ok: false,
      error: "Cannot pass positional file patterns together with --stdin."
    };
  }

  if (values.stdin && !values["stdin-filepath"]) {
    return {
      ok: false,
      error: "--stdin requires --stdin-filepath <path> to infer language and config."
    };
  }

  if (values.init && (values.write || values.check || values.stdin)) {
    return {
      ok: false,
      error: "--init cannot be combined with --write, --check, or --stdin."
    };
  }

  if (fromPrettier && !values.init) {
    return {
      ok: false,
      error: "--from-prettier can only be used together with --init."
    };
  }

  if (values["cache-location"] !== undefined && !values.cache) {
    return {
      ok: false,
      error: "--cache-location requires --cache."
    };
  }

  if (values.cache && (!values.write && !values.check)) {
    return {
      ok: false,
      error: "--cache can only be used with --write (-w) or --check (-c)."
    };
  }

  const mode: CliMode = values.init
    ? "init"
    : values.stdin
      ? "stdin"
      : values.write
        ? "write"
        : values.check
          ? "check"
          : "default";

  return {
    ok: true,
    args: {
      mode,
      patterns: positionals,
      ...(values["stdin-filepath"] !== undefined ? { stdinFilepath: values["stdin-filepath"] } : {}),
      ...(values.config !== undefined ? { configPath: values.config } : {}),
      ...(values.cache ? { cache: true } : {}),
      ...(values["cache-location"] !== undefined ? { cacheLocation: values["cache-location"] } : {}),
      ...(fromPrettier ? { fromPrettier: true } : {}),
      ...(fromPrettierPath !== undefined ? { fromPrettierPath } : {}),
      force: Boolean(values.force)
    }
  };
}

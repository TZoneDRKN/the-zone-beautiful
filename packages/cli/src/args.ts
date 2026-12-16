import { parseArgs } from "node:util";

export type CliMode = "write" | "check" | "stdin" | "init" | "default" | "help" | "version";

export interface ParsedCliArgs {
  readonly mode: CliMode;
  readonly patterns: readonly string[];
  readonly stdinFilepath?: string;
  readonly configPath?: string;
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
    "      --init                   Create a starter .tzonebeautiful.json in cwd",
    "      --force                  Allow --init to overwrite an existing .tzonebeautiful.json",
    "  -v, --version                Print version",
    "  -h, --help                   Print help"
  ].join("\n");
}

export function parseCliArgs(argv: readonly string[]): ParseCliArgsResult {
  let values: {
    write?: boolean;
    check?: boolean;
    stdin?: boolean;
    "stdin-filepath"?: string;
    config?: string;
    init?: boolean;
    force?: boolean;
    version?: boolean;
    help?: boolean;
  };
  let positionals: string[];

  try {
    const parsed = parseArgs({
      args: [...argv],
      allowPositionals: true,
      strict: true,
      options: {
        write: { type: "boolean", short: "w" },
        check: { type: "boolean", short: "c" },
        stdin: { type: "boolean" },
        "stdin-filepath": { type: "string" },
        config: { type: "string" },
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
      force: Boolean(values.force)
    }
  };
}

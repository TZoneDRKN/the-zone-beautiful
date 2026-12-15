# CLI (`tzone-beautiful` / `tzb`) Implementation Plan

> **Execution Guide:** Implement tasks sequentially in TDD order (`- [ ]`). Requires [01-monorepo-and-core.md](./01-monorepo-and-core.md), [02-lang-js.md](./02-lang-js.md), and [03-lang-web.md](./03-lang-web.md).

**Goal:** Build `packages/cli`, delivering the cross-platform `tzone-beautiful` (alias `tzb`) Node.js CLI sharing the exact `core` config/ignore engine and V1 language plugins as the VS Code extension.

**Architecture:** `packages/cli` (`@the-zone-beautiful/cli`) uses Node's native `util.parseArgs`, `fast-glob`, and `ignore`, bundled/compiled cleanly with build-time version injection (`__CLI_VERSION__`) and deterministic `0`/`1`/`2` exit codes.

**Tech Stack:** TypeScript `5.x`, Node.js `node:util` (`parseArgs`), `fast-glob`, `ignore`, `esbuild`, `@the-zone-beautiful/core`, `@the-zone-beautiful/lang-js`, `@the-zone-beautiful/lang-web`, Vitest.

**Spec:** [Technical Spec](../spec.md) (§6, §8) | [PRD](../prd.md) (§7.2, §9.7)

## Global Constraints
- Binary names in `packages/cli/package.json`: `"bin": { "tzone-beautiful": "./dist/cli.js", "tzb": "./dist/cli.js" }`.
- `--write` + `--check` together MUST exit `2`; `--stdin` + file patterns MUST exit `2`; `--stdin` without `--stdin-filepath` MUST exit `2`.
- `--init` MUST refuse to overwrite an existing `.tzonebeautiful.json` or `.tzonebeautiful.jsonc` unless `--force` is passed (exit `2`).
- Broad globs auto-filter to V1 extensions; 0 matching files emits `[WARN]` to `stderr` and exits `0`.
- Embedded HTML fallback (`EMBEDDED_PARSE_FALLBACK`) emits `[WARN]` to `stderr` and exits `0`.

## Review Focus
1. **Flag conflicts (`--write --check`, `--stdin foo.js`, `--stdin` without `--stdin-filepath`):** Pinned by `args.test.ts` asserting exact exit code `2` and `stderr` diagnostics.
2. **Nested `.gitignore` and `.tzonebeautifulignore` precedence across subdirectories + `--stdin --stdin-filepath` ignore parity:** Pinned by `files.test.ts` and `cli.integration.test.ts`.
3. **Single-file non-destructive `stdout` default vs. multi-file safety refusal (`exit 2`):** Pinned by `cli.integration.test.ts`.
4. **Unchanged files not rewritten on `--write` (preserving `mtimeMs`):** Pinned by `runner.test.ts`.
5. **`--init` refusing overwrite without `--force`, and succeeding with `--force`:** Pinned by `init.test.ts`.

---

### File Map
- Create: `packages/cli/package.json`, `packages/cli/tsconfig.json`, `packages/cli/esbuild.config.mjs`, `packages/cli/src/env.d.ts`
- Create: `packages/cli/src/args.ts`, `packages/cli/src/files.ts`, `packages/cli/src/init.ts`, `packages/cli/src/runner.ts`, `packages/cli/src/cli.ts`
- Test: `packages/cli/test/args.test.ts`, `packages/cli/test/files.test.ts`, `packages/cli/test/init.test.ts`, `packages/cli/test/runner.test.ts`, `packages/cli/test/cli.integration.test.ts`

---

### Task 1: CLI Package Setup & Argument Parser

**Files:**
- Create: `packages/cli/package.json`
- Create: `packages/cli/tsconfig.json`
- Create: `packages/cli/src/args.ts`
- Test: `packages/cli/test/args.test.ts`

**Interfaces:**
- Produces:
  - `ParsedCliArgs`: `{ mode: "write" | "check" | "stdin" | "init" | "default" | "help" | "version"; patterns: string[]; stdinFilepath?: string; configPath?: string; force: boolean }`
  - `parseCliArgs(argv: readonly string[]): { ok: true; args: ParsedCliArgs } | { ok: false; error: string }`
  - `formatHelpText(): string`

- [ ] **Step 1: Create `packages/cli/package.json` & `tsconfig.json` and run `npm install`**
  Configure `"type": "module"`, `"bin": { "tzone-beautiful": "./dist/cli.js", "tzb": "./dist/cli.js" }`, `"scripts": { "build": "node esbuild.config.mjs" }`, dependencies `fast-glob`, `ignore`, and workspace packages `@the-zone-beautiful/{core,lang-js,lang-web}`. `packages/cli/tsconfig.json` extends `../../tsconfig.base.json` with `"rootDir": "src"`, `"outDir": "dist"`, `"references": [{ "path": "../core" }, { "path": "../lang-js" }, { "path": "../lang-web" }]`.
- [ ] **Step 2: Write the failing tests in `packages/cli/test/args.test.ts`**
  Assert:
  - `-w` / `--write`, `-c` / `--check`, `--stdin --stdin-filepath foo.tsx`, `--config cfg.json`, `--init --force`, `-v`, `-h`.
  - `--write --check` returns `{ ok: false }` with conflict message.
  - `--stdin a.ts` returns `{ ok: false }`.
  - `--stdin` without `--stdin-filepath` returns `{ ok: false }`.
  - Unknown flag `--bogus` returns `{ ok: false }`.
- [ ] **Step 3: Run test to verify it fails**
  Run: `npx vitest run packages/cli/test/args.test.ts`
  Expected: FAIL with missing `args.ts`.
- [ ] **Step 4: Implement `parseCliArgs` and `formatHelpText` in `packages/cli/src/args.ts`**
  Use `node:util` `parseArgs` with strict option typing and conflict validation per Spec §6.2–§6.3.
- [ ] **Step 5: Run test to verify it passes**
  Run: `npx vitest run packages/cli/test/args.test.ts`
  Expected: PASS.
- [ ] **Step 6: Commit**
  ```bash
  git add packages/cli/package.json packages/cli/tsconfig.json packages/cli/src/args.ts packages/cli/test/args.test.ts package-lock.json
  git commit -m "feat(cli): add package manifest and strict parseArgs argument validator"
  ```

---

### Task 2: File Discovery, Nested Ignore Resolution & `--init`

**Files:**
- Create: `packages/cli/src/files.ts`
- Create: `packages/cli/src/init.ts`
- Test: `packages/cli/test/files.test.ts`
- Test: `packages/cli/test/init.test.ts`

**Interfaces:**
- Consumes: `IgnoreResolver`, `FormatterRegistry`, `BUILT_IN_DEFAULTS` (`@the-zone-beautiful/core`).
- Produces:
  - `discoverTargetFiles(patterns: readonly string[], cwd: string, registry: FormatterRegistry, ignoreResolver: IgnoreResolver): Promise<{ files: string[]; unsupportedExplicit: string[] }>`
  - `STARTER_CONFIG_JSON: string`
  - `writeStarterConfig(cwd: string, force: boolean): Promise<{ ok: true; path: string } | { ok: false; message: string }>`

- [ ] **Step 1: Write the failing tests in `files.test.ts` and `init.test.ts`**
  Assert:
  - Directory/glob patterns (`"."`, `"src/**"`, and Windows backslash inputs `"src\\**\\*.ts"`) normalize separators for `fast-glob`, return only V1 supported extensions, and filter out `node_modules/`, `.git/`, nested `.gitignore` entries, and nested `.tzonebeautifulignore` entries via shared `ignoreResolver`.
  - Explicit unsupported path (`README.md`) is reported in `unsupportedExplicit`.
  - `writeStarterConfig(dir, false)` creates valid `.tzonebeautiful.json` matching `schemas/tzonebeautiful.schema.json`; calling again with `force: false` returns `{ ok: false }`; calling with `force: true` overwrites cleanly.
- [ ] **Step 2: Run tests to verify they fail**
  Run: `npx vitest run packages/cli/test/files.test.ts packages/cli/test/init.test.ts`
  Expected: FAIL with missing `files.ts` / `init.ts`.
- [ ] **Step 3: Implement `files.ts` and `init.ts`**
  Combine `fast-glob` expansion, nested `.gitignore` + `IgnoreResolver` (`.tzonebeautifulignore`), and deterministic starter config generation.
- [ ] **Step 4: Run tests to verify they pass**
  Run: `npx vitest run packages/cli/test/files.test.ts packages/cli/test/init.test.ts`
  Expected: PASS.
- [ ] **Step 5: Commit**
  ```bash
  git add packages/cli/src/files.ts packages/cli/src/init.ts packages/cli/test/files.test.ts packages/cli/test/init.test.ts
  git commit -m "feat(cli): implement file glob discovery, nested ignore filtering, and --init"
  ```

---

### Task 3: Execution Runner (`--write`, `--check`, `--stdin`, Single-File `stdout`)

**Files:**
- Create: `packages/cli/src/env.d.ts`
- Create: `packages/cli/src/runner.ts`
- Create: `packages/cli/src/cli.ts`
- Test: `packages/cli/test/runner.test.ts`

**Interfaces:**
- Consumes: `parseCliArgs`, `discoverTargetFiles`, `writeStarterConfig`, `ConfigLoader`, `IgnoreResolver`, `formatDocument`, `jsLanguagePlugin`, `webLanguagePlugins`.
- Produces:
  - `CliIO`: `{ cwd: string; stdin: AsyncIterable<Buffer | string>; stdout(msg: string): void; stderr(msg: string): void }`
  - `runCli(argv: readonly string[], io: CliIO): Promise<0 | 1 | 2>`

- [ ] **Step 1: Write the failing tests in `packages/cli/test/runner.test.ts`**
  Assert:
  - `--check` returns `0` when all clean, `1` (listing sorted dirty relative paths to `stdout`) when dirty, `2` on parse/config error.
  - `--write` rewrites dirty files, skips writing clean files (preserving `mtimeMs`), and processes batches concurrently (limit 16).
  - Single explicit file with no action flag prints formatted output to `stdout` without touching disk; multiple files with no action flag prints guidance to `stderr` and exits `2`.
  - `--stdin --stdin-filepath` honors `.tzonebeautifulignore` (passes ignored input unchanged with exit `0`).
  - HTML with broken `<script>` triggers `[WARN]` on `stderr` and exits `0`.
  - Broad glob matching 0 supported files prints `[WARN]` to `stderr` and exits `0`.
- [ ] **Step 2: Run test to verify it fails**
  Run: `npx vitest run packages/cli/test/runner.test.ts`
  Expected: FAIL with missing `runner.ts` / `cli.ts`.
- [ ] **Step 3: Implement `env.d.ts`, `runner.ts`, and `cli.ts`**
  Declare `declare const __CLI_VERSION__: string | undefined;` in `env.d.ts` with `typeof __CLI_VERSION__ !== "undefined" ? __CLI_VERSION__ : "0.0.0-dev"` fallback so Vitest/`tsc` run cleanly prior to bundling. Wire `FormatterRegistry` with `jsLanguagePlugin` + `webLanguagePlugins`, concurrency-16 batch execution with sorted `--check` output, `stdout`/`stderr` formatting, and `cli.ts`.
- [ ] **Step 4: Run test to verify it passes**
  Run: `npx vitest run packages/cli/test/runner.test.ts`
  Expected: PASS.
- [ ] **Step 5: Commit**
  ```bash
  git add packages/cli/src/runner.ts packages/cli/src/cli.ts packages/cli/test/runner.test.ts
  git commit -m "feat(cli): implement CLI runner and entrypoint for write, check, and stdin modes"
  ```

---

### Task 4: CLI Bundle & Process-Spawn Integration Tests

**Files:**
- Create: `packages/cli/esbuild.config.mjs`
- Modify: `packages/cli/package.json`
- Test: `packages/cli/test/cli.integration.test.ts`

**Interfaces:**
- Produces: runnable `./dist/cli.js` with `#!/usr/bin/env node` banner and build-time `__CLI_VERSION__` (zero `import.meta.url` dependency).

- [ ] **Step 1: Write `packages/cli/esbuild.config.mjs` and verify `"build"` script in `packages/cli/package.json`**
  Bundle `src/cli.ts` + workspace/npm dependencies into self-contained ESM `dist/cli.js` (`--bundle --platform=node --format=esm`, `--define:__CLI_VERSION__=...`) with a banner injecting `#!/usr/bin/env node\nimport { createRequire as __createRequire } from "node:module";\nconst require = __createRequire(import.meta.url);` so bundled CJS dependencies (`fast-glob`, `postcss`, `@babel/parser`, etc.) resolve Node built-ins cleanly at runtime.
- [ ] **Step 2: Write the failing tests in `packages/cli/test/cli.integration.test.ts`**
  Spawn `node packages/cli/dist/cli.js` via `node:child_process` in isolated temp workspaces verifying:
  - `--version` and `--help` exit `0`.
  - End-to-end `--init`, `--check` (`1` -> `--write` -> `--check` `0`), `--stdin --stdin-filepath`, CRLF preservation, and `PARSE_ERROR` (`2`).
- [ ] **Step 3: Build CLI and run integration + typecheck suite**
  Run: `npm run build; npx vitest run packages/cli; npx tsc -b --noEmit tsconfig.json`
  Expected: PASS (bundled CLI executes cleanly across all spawned scenarios).
- [ ] **Step 4: Commit**
  ```bash
  git add packages/cli/esbuild.config.mjs packages/cli/package.json packages/cli/test/cli.integration.test.ts
  git commit -m "feat(cli): add esbuild CLI bundle and spawned process integration tests"
  ```

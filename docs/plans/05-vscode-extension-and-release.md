# VS Code Extension, Packaging & Release Verification Plan

> **Execution Guide:** Implement tasks sequentially in TDD order (`- [ ]`). Requires [01-monorepo-and-core.md](./01-monorepo-and-core.md), [02-lang-js.md](./02-lang-js.md), [03-lang-web.md](./03-lang-web.md), and [04-cli.md](./04-cli.md).

**Goal:** Build, bundle, test, benchmark, and package `packages/vscode-extension` (`TZoneDRKN.the-zone-beautiful`) for the VS Code Marketplace (`<= 3 MB` `.vsix`, zero Prettier dependency, `p95 <= 50 ms` per 1,000-line file) with GitHub Actions CI.

**Architecture:** `packages/vscode-extension` registers `DocumentFormattingEditProvider` and `DocumentRangeFormattingEditProvider` for the 7 V1 languages, delegating to `@the-zone-beautiful/core`, `lang-js`, and `lang-web`. `esbuild` bundles the extension into a single CJS `dist/extension.js` (`--external:vscode`), while a pre-package script stages Marketplace assets and `schemas/tzonebeautiful.schema.json` before `vsce package --no-dependencies`.

**Tech Stack:** TypeScript `5.x`, `@types/vscode` (`^1.85.0`), `esbuild`, `@vscode/vsce`, `@vscode/test-electron`, Vitest, GitHub Actions.

**Spec:** [Technical Spec](../spec.md) (§7–§9) | [PRD](../prd.md) (§9.5–§9.6, §10–§11)

## Global Constraints
- Marketplace manifest identity: `"publisher": "TZoneDRKN"`, `"name": "the-zone-beautiful"`, `"displayName": "The Zone Beautiful"`, `"engines": { "vscode": "^1.85.0" }`.
- Zero `prettier` or `esbenp.prettier-vscode` dependency anywhere in the repository or `.vsix`.
- `.vsix` size MUST be `<= 3 MB` (`3,145,728` bytes), containing ONLY `dist/extension.js`, `package.json`, `README.md`, `CHANGELOG.md`, `LICENSE`, `assets/icon.png` (`>= 128x128` PNG, no SVG), and `schemas/tzonebeautiful.schema.json`.
- Project `.tzonebeautiful.json` / `.tzonebeautiful.jsonc` overrides ALL VS Code `theZoneBeautiful.*` formatting options; operational settings (`enable`, `debugLogs`, `configPath`, `ignorePath`) always read from VS Code; `theZoneBeautiful.configPath` takes highest priority; `editor.tabSize` is never inherited.
- Never rely on `import.meta.url` in CJS extension runtime code.

## Review Focus
1. **Non-`file:` / `untitled:` documents & multi-root workspaces (`workspace.getWorkspaceFolder`):** Pinned by `settings.test.ts` verifying untitled buffers skip filesystem config walk and format using VS Code settings without throwing.
2. **Range formatting on expression-only slices (`{ a: 1 }` not misparsed as `BlockStatement`) and `effectivePrintWidth = Math.max(40, printWidth - baseIndentWidth)`:** Pinned by `rangeFormatter.test.ts`.
3. **Minimal-diff `vscode.TextEdit[]` on 500-line file with 2 dirty lines & status bar clearing on `onDidChangeActiveTextEditor`:** Pinned by `documentFormatter.test.ts` and Extension Host smoke test.
4. **`.vsix` audit checking exact `vsce ls` contents, `<= 3 MB` archive size, PNG icon dimensions, and zero `prettier` in lockfile:** Pinned by `scripts/audit-release.mjs` + Task 4 test.
5. **1,000-line `.tsx`/`.ts`/`.html`/`.scss` `p95 <= 50 ms` latency target:** Pinned by `benchmarks/format.bench.ts`.

---

### File Map
- Create: `packages/vscode-extension/package.json`, `packages/vscode-extension/tsconfig.json`, `packages/vscode-extension/.vscodeignore`, `packages/vscode-extension/esbuild.config.mjs`
- Create: `packages/vscode-extension/README.md`, `packages/vscode-extension/CHANGELOG.md`, `packages/vscode-extension/LICENSE`, `packages/vscode-extension/assets/icon.png`
- Create: `packages/vscode-extension/src/env.d.ts`, `packages/vscode-extension/src/settings.ts`, `packages/vscode-extension/src/ui/diagnostics.ts`, `packages/vscode-extension/src/providers/documentFormatter.ts`, `packages/vscode-extension/src/providers/rangeFormatter.ts`, `packages/vscode-extension/src/commands.ts`, `packages/vscode-extension/src/extension.ts`
- Create: `scripts/audit-release.mjs`, `benchmarks/format.bench.ts`, `.github/workflows/ci.yml`
- Test: `packages/vscode-extension/test/settings.test.ts`, `packages/vscode-extension/test/documentFormatter.test.ts`, `packages/vscode-extension/test/rangeFormatter.test.ts`, `packages/vscode-extension/test/commands.test.ts`, `packages/vscode-extension/test/e2e/runTest.ts`, `packages/vscode-extension/test/e2e/extension.e2e.test.ts`

---

### Task 1: Extension Manifest, Settings Schema & Operational Config Bridge

**Files:**
- Create: `packages/vscode-extension/package.json`
- Create: `packages/vscode-extension/tsconfig.json`
- Create: `packages/vscode-extension/src/settings.ts`
- Test: `packages/vscode-extension/test/settings.test.ts`

**Interfaces:**
- Consumes: `ConfigLoader`, `IgnoreResolver`, `ZoneBeautifulConfig`, `ResolvedConfig` (`@the-zone-beautiful/core`).
- Produces:
  - `OperationalSettings`: `{ enable: boolean; debugLogs: boolean; configPath?: string; ignorePath?: string }`
  - `readOperationalSettings(workspaceConfig: VsCodeConfigLike, workspaceFolderFsPath?: string): OperationalSettings`
  - `readEditorFormattingSettings(workspaceConfig: VsCodeConfigLike): Partial<ZoneBeautifulConfig>`
  - `resolveDocumentFormattingContext(opts: { uriScheme: string; fsPath?: string; workspaceFolderFsPath?: string; workspaceConfig: VsCodeConfigLike; configLoader: ConfigLoader; ignoreResolver: IgnoreResolver }): Promise<{ ignored: boolean; config: ResolvedConfig; source: string }>`

- [ ] **Step 1: Create `packages/vscode-extension/package.json` & `tsconfig.json` and run `npm install`**
  - `package.json`: keep CJS (OMIT `"type": "module"`), include exact Marketplace fields (`publisher: "TZoneDRKN"`, `name: "the-zone-beautiful"`, `displayName: "The Zone Beautiful"`, `icon: "assets/icon.png"`, `engines.vscode: "^1.85.0"`, `main: "./dist/extension.js"`), lazy `activationEvents` for all 7 V1 languages + 4 commands, full `contributes.configuration`, `contributes.jsonValidation` -> `./schemas/tzonebeautiful.schema.json`, `contributes.commands`, scripts (`"build": "node esbuild.config.mjs"`, `"test:e2e": "node ./dist/test/e2e/runTest.js"`), dependencies `@the-zone-beautiful/{core,lang-js,lang-web}`, and devDependencies `@types/vscode`, `esbuild`, `@vscode/vsce`, `@vscode/test-electron`, `mocha`, `@types/mocha`.
  - `tsconfig.json`: set `"module": "ESNext"`, `"moduleResolution": "Bundler"`, `"noEmit": true`, `"strict": true` (avoiding `TS1479` when importing pure-ESM workspace packages before `esbuild` bundles to CJS).
- [ ] **Step 2: Write the failing tests in `packages/vscode-extension/test/settings.test.ts`**
  Using mocked `VsCodeConfigLike` objects, assert:
  - `untitled:` URI skips filesystem config/ignore discovery and uses VS Code `theZoneBeautiful.*` settings (including nested `theZoneBeautiful.lineBreaks.*` deserialization).
  - Explicit `theZoneBeautiful.configPath` (resolved relative to `workspaceFolderFsPath`) overrides nearby `.tzonebeautiful.json`.
  - When `.tzonebeautiful.json` exists, VS Code `theZoneBeautiful.tabWidth: 2` is ignored (project wins).
  - Never inspects or inherits `editor.tabSize` / `editor.insertSpaces`.
- [ ] **Step 3: Run test to verify it fails**
  Run: `npx vitest run packages/vscode-extension/test/settings.test.ts`
  Expected: FAIL with missing `settings.ts`.
- [ ] **Step 4: Implement `src/settings.ts`**
  Implement `readOperationalSettings`, `readEditorFormattingSettings`, and `resolveDocumentFormattingContext` per Spec §7.1–§7.2.
- [ ] **Step 5: Run test to verify it passes**
  Run: `npx vitest run packages/vscode-extension/test/settings.test.ts`
  Expected: PASS.
- [ ] **Step 6: Commit**
  ```bash
  git add packages/vscode-extension/package.json packages/vscode-extension/tsconfig.json packages/vscode-extension/src/settings.ts packages/vscode-extension/test/settings.test.ts package-lock.json
  git commit -m "feat(vscode-extension): add extension manifest, configuration schema, and settings resolver"
  ```

---

### Task 2: Document & Range Formatting Providers + Diagnostics UX

**Files:**
- Create: `packages/vscode-extension/src/ui/diagnostics.ts`
- Create: `packages/vscode-extension/src/providers/documentFormatter.ts`
- Create: `packages/vscode-extension/src/providers/rangeFormatter.ts`
- Test: `packages/vscode-extension/test/documentFormatter.test.ts`
- Test: `packages/vscode-extension/test/rangeFormatter.test.ts`

**Interfaces:**
- Consumes: `formatDocument`, `computeLineEdits`, `FormatterRegistry`, `EnclosingRangeMatch` (`@the-zone-beautiful/core`), `resolveDocumentFormattingContext`.
- Produces:
  - `DiagnosticsController` (`logDebug`, `logInfo`, `logWarning`, `showError`, `clearStatus`, `dispose`)
  - `provideDocumentEdits(docAdapter, deps): Promise<LineEdit[]>`
  - `provideRangeEdits(docAdapter, rangeOffsets, deps): Promise<LineEdit[]>`

- [ ] **Step 1: Write the failing tests in `documentFormatter.test.ts` and `rangeFormatter.test.ts`**
  Assert:
  - Ignored files (`.tzonebeautifulignore`) or `enable: false` return `[]`.
  - 500-line document with 2 dirty lines returns exactly 2 minimal `LineEdit`s.
  - `PARSE_ERROR` and `CONFIG_ERROR` return `[]`, log `[ERROR] <file>:<line>:<col> <code>` to OutputChannel, and set `StatusBarItem` text; `clearStatus()` / clean format / editor tab switch clears status.
  - Range formatting snaps partial selection via `plugin.findEnclosingRange`, converts `baseIndentLevel` -> `baseIndentWidth = baseIndentLevel * config.tabWidth` (with `effectivePrintWidth = Math.max(40, printWidth - baseIndentWidth)`), formats `{ a: 1 }` when `isExpressionOnly: true` via synthetic statement wrapping (`const __tzb_expr__ = (${slice});`) without losing outer `{...}`, maps `LineEdit` positions onto document line/char coordinates when `startOffset` is mid-line, re-indents lines 2..N, and recursively formats `EnclosingRangeMatch.embedded` HTML `<script>`/`<style>` selections.
- [ ] **Step 2: Run tests to verify they fail**
  Run: `npx vitest run packages/vscode-extension/test/documentFormatter.test.ts packages/vscode-extension/test/rangeFormatter.test.ts`
  Expected: FAIL with missing provider modules.
- [ ] **Step 3: Implement `diagnostics.ts`, `documentFormatter.ts`, and `rangeFormatter.ts`**
  Keep VS Code API adapter thin so pure provider logic tests cleanly under Vitest without Electron, while wiring real `vscode.TextEdit` conversion at the boundary.
- [ ] **Step 4: Run tests to verify they pass**
  Run: `npx vitest run packages/vscode-extension/test/documentFormatter.test.ts packages/vscode-extension/test/rangeFormatter.test.ts`
  Expected: PASS.
- [ ] **Step 5: Commit**
  ```bash
  git add packages/vscode-extension/src/ui/ packages/vscode-extension/src/providers/ packages/vscode-extension/test/documentFormatter.test.ts packages/vscode-extension/test/rangeFormatter.test.ts
  git commit -m "feat(vscode-extension): add document/range formatting providers and diagnostics UI"
  ```

---

### Task 3: Extension Commands, File Watchers & Entry Point

**Files:**
- Create: `packages/vscode-extension/src/env.d.ts`
- Create: `packages/vscode-extension/src/commands.ts`
- Create: `packages/vscode-extension/src/extension.ts`
- Test: `packages/vscode-extension/test/commands.test.ts`

**Interfaces:**
- Consumes: `provideDocumentEdits`, `provideRangeEdits`, `DiagnosticsController`, `ConfigLoader`, `IgnoreResolver`, `jsLanguagePlugin`, `webLanguagePlugins`.
- Produces:
  - `activate(context: vscode.ExtensionContext): Promise<void>`
  - `deactivate(): void`
  - `applyDefaultFormatterSettings(target: "workspace" | "global", configUpdater): Promise<void>`

- [ ] **Step 1: Write the failing tests in `packages/vscode-extension/test/commands.test.ts`**
  Assert:
  - `applyDefaultFormatterSettings("workspace", ...)` writes `"editor.defaultFormatter": "TZoneDRKN.the-zone-beautiful"` for all 7 V1 language keys (`[javascript]`, `[javascriptreact]`, `[typescript]`, `[typescriptreact]`, `[html]`, `[css]`, `[scss]`).
  - `createConfigFile` refuses overwrite unless user confirms, and writes `.tzonebeautiful.json` matching starter config.
  - `theZoneBeautiful.formatDocument` triggers `editor.action.formatDocument` (or directly applies edits via active editor formatting provider).
- [ ] **Step 2: Run test to verify it fails**
  Run: `npx vitest run packages/vscode-extension/test/commands.test.ts`
  Expected: FAIL with missing `commands.ts` / `extension.ts`.
- [ ] **Step 3: Implement `env.d.ts`, `commands.ts`, and `extension.ts`**
  Declare `declare const __EXT_VERSION__: string | undefined;` in `env.d.ts` with `typeof __EXT_VERSION__ !== "undefined" ? __EXT_VERSION__ : "0.0.0-dev"` fallback. Register all 7 `DocumentFormattingEditProvider` and `DocumentRangeFormattingEditProvider` instances, 4 commands (including `Set as Default Formatter` QuickPick for Workspace vs. Global User), `FileSystemWatcher` for `**/.tzonebeautiful.{json,jsonc}` and `**/.tzonebeautifulignore`, `onDidChangeConfiguration`, and `onDidChangeActiveTextEditor` status bar clearing per Spec §7.2–§7.3.
- [ ] **Step 4: Run test to verify it passes**
  Run: `npx vitest run packages/vscode-extension/test/commands.test.ts`
  Expected: PASS.
- [ ] **Step 5: Commit**
  ```bash
  git add packages/vscode-extension/src/commands.ts packages/vscode-extension/src/extension.ts packages/vscode-extension/test/commands.test.ts
  git commit -m "feat(vscode-extension): wire commands, watchers, and extension activation entry point"
  ```

---

### Task 4: Bundling, Marketplace Assets & `.vsix` Packaging Audit

**Files:**
- Create: `packages/vscode-extension/esbuild.config.mjs`
- Create: `packages/vscode-extension/.vscodeignore`
- Create: `packages/vscode-extension/README.md`, `packages/vscode-extension/CHANGELOG.md`, `packages/vscode-extension/LICENSE` (MIT), `packages/vscode-extension/assets/icon.png` (`>= 128x128` PNG)
- Create: `README.md`, `LICENSE` (root repo MIT & public showcase README)
- Create: `scripts/audit-release.mjs`
- Modify: `package.json`

**Interfaces:**
- Produces: `packages/vscode-extension/dist/extension.js`, staged `packages/vscode-extension/schemas/tzonebeautiful.schema.json`, packaged `.vsix`, and root `npm run audit:release` verification script.

- [ ] **Step 1: Write `esbuild.config.mjs`, `.vscodeignore`, Marketplace docs/assets, and `scripts/audit-release.mjs`**
  - `esbuild.config.mjs`: bundles `src/extension.ts` -> `dist/extension.js` (`--platform=node --format=cjs --external:vscode --minify --define:__EXT_VERSION__`), compiles `test/e2e/*.ts` -> `dist/test/e2e/*.js` (CJS for `@vscode/test-electron`), and copies `../../schemas/tzonebeautiful.schema.json` into `packages/vscode-extension/schemas/tzonebeautiful.schema.json`.
  - `.vscodeignore`: excludes `src/`, `test/`, `dist/test/`, `node_modules/`, `tsconfig.json`, `esbuild.config.mjs`, `vitest.config.*`, `*.tsbuildinfo`, `*.map`, `*.vsix`.
  - `assets/icon.png`: generate a clean `>= 128x128` (e.g., `256x256`) PNG extension icon (no SVG in Marketplace assets or README).
  - `scripts/audit-release.mjs`: asserts zero `prettier` / `esbenp.prettier-vscode` in any `package.json` or `package-lock.json`, asserts no `.svg` image references and only `https://` external URLs in `packages/vscode-extension/README.md` and `CHANGELOG.md`, executes `vsce` via `@vscode/vsce` API (or Windows-safe `.cmd`/shell wrapper) to verify `vsce ls` matches ONLY the 7 allowed files and `vsce package --no-dependencies` outputs a `.vsix` `<= 3,145,728` bytes (`3 MB`).
- [ ] **Step 2: Run build and release audit**
  Run: `npm run build --workspace=@the-zone-beautiful/vscode-extension; npm run audit:release`
  Expected: `dist/extension.js` builds cleanly, `.vsix` builds `<= 3 MB`, `vsce ls` shows only allowed artifacts, and Prettier-independence check passes.
- [ ] **Step 3: Commit**
  ```bash
  git add packages/vscode-extension/esbuild.config.mjs packages/vscode-extension/.vscodeignore packages/vscode-extension/README.md packages/vscode-extension/CHANGELOG.md packages/vscode-extension/LICENSE packages/vscode-extension/assets/icon.png README.md LICENSE scripts/audit-release.mjs package.json
  git commit -m "build(vscode-extension): add esbuild CJS bundler, Marketplace assets, and .vsix audit"
  ```

---

### Task 5: Extension Host Smoke Tests, Performance Benchmark & GitHub Actions CI

**Files:**
- Create: `packages/vscode-extension/test/e2e/runTest.ts`
- Create: `packages/vscode-extension/test/e2e/extension.e2e.test.ts`
- Create: `benchmarks/format.bench.ts`
- Create: `.github/workflows/ci.yml`
- Modify: `package.json`

**Interfaces:**
- Produces: automated Extension Host verification script, `npm run bench`, and CI workflow covering Node `20.x` & `22.x`.

- [ ] **Step 1: Write Extension Host smoke suite (`packages/vscode-extension/test/e2e/`)**
  Launch `@vscode/test-electron` against bundled extension and assert:
  - `vscode.executeFormatDocumentProvider` formats the motivating multi-line JSX without collapsing it, preserves cursor/minimal `TextEdit`s on a 500-line file, honors `.tzonebeautifulignore`, and executes `executeFormatRangeProvider` cleanly.
- [ ] **Step 2: Write `benchmarks/format.bench.ts`**
  Generate/load representative 1,000-line `.tsx`, `.ts`, `.html`, and `.scss` inputs, run warmup + 50 iterations each, compute `p95` latency (`<= 50 ms` for every language), and verify extension bundle cold activation latency (`<= 100 ms`).
- [ ] **Step 3: Write `.github/workflows/ci.yml`**
  Run on `push` / `pull_request` to `main` across Node `20` and `22` (`ubuntu-latest` and `windows-latest` matrix): `npm ci`, `npm run typecheck`, `npm test`, `npm run build`, `npm run audit:release`, `xvfb-run -a npm run test:e2e` (Linux) / `npm run test:e2e` (Windows), and `npm run bench`.
- [ ] **Step 4: Run full project verification gate locally**
  Run: `npm run typecheck; npm test; npm run build; npm run audit:release; npm run test:e2e; npm run bench`
  Expected: All unit, golden fixture, idempotency, CLI integration, Extension Host smoke, `.vsix` `<= 3 MB`, zero-Prettier, and `p95 <= 50 ms` / cold activation `<= 100 ms` benchmark gates PASS.
- [ ] **Step 5: Commit**
  ```bash
  git add packages/vscode-extension/test/e2e/ benchmarks/format.bench.ts .github/workflows/ci.yml package.json
  git commit -m "test: add VS Code Extension Host smoke suite, p95 benchmark, and GitHub Actions CI"
  ```

# Monorepo & Core Engine Implementation Plan

> **Execution Guide:** Implement tasks sequentially in TDD order (`- [ ]`). Verify every task's test gate passes before starting the next task.

**Goal:** Initialize the npm TypeScript monorepo, JSON Schema, and `packages/core` (`Doc IR`, `preserveBreak` primitives, iterative Wadler-Lindig printer, `.tzonebeautiful.json`/`.tzonebeautifulignore` engine, `LanguagePlugin` fail-closed orchestrator, and Myers `LineEdit` engine).

**Architecture:** `packages/core` is a zero-parser-dependency ESM package (`"type": "module"`) providing the layout IR, two-tier configuration/ignore resolver, async plugin orchestrator, and line-granular diff builder shared identically by all language plugins, the CLI, and the VS Code extension.

**Tech Stack:** Node.js `>= 20.0.0`, `npm` workspaces, TypeScript `5.x` (`strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`), Vitest, `diff`, `ignore`, `jsonc-parser`, `picomatch`.

**Spec:** [Technical Spec](../spec.md) (§1–§3, §8) | [PRD](../prd.md) (§6, §9.1–§9.5)

## Global Constraints
- Zero runtime or dev dependency on `prettier` or `esbenp.prettier-vscode`.
- `packages/core` MUST NEVER import `@babel/parser`, `parse5`, `postcss`, or `vscode`.
- Internal packages (`core`, `lang-js`, `lang-web`, `cli`) use `"type": "module"` and `"module": "NodeNext"`.
- Default formatting values: `tabWidth: 4`, `useTabs: false`, `printWidth: 100`, `endOfLine: "auto"`, `quotes: "double"`, `jsxQuotes: "double"`, `semicolons: "insert"`, `trailingComma: "es5"`, `bracketSpacing: true`, `bracketSameLine: false`, `singleAttributePerLine: false`, `arrowParens: "always"`, `placeOpenBraceOnNewLine: false`, `alignObjectProperties: "none"`, `returnParentheses: "auto"`, `htmlWhitespaceSensitivity: "css"`, `maxBlankLines: 1`, `preserveEdgeBlankLines: false`, `trimTrailingWhitespace: true`, `insertFinalNewline: true`, all `lineBreaks.*: "preserve"`.
- Never use `import.meta.url` in runtime library code that will be bundled into CJS for VS Code.

## Review Focus
1. **Unclosed/nested `DedentDoc` or `IndentDoc` visual width drift under `useTabs: true` + `align`:** Pinned by `printer.test.ts` testing `indent(align("  ", ...))` and `dedent(...)` mixed with tabs.
2. **`VerbatimDoc` protection against `maxBlankLines` and `trimTrailingWhitespace`:** Pinned by `printer.test.ts` verifying triple blank lines and trailing spaces inside `verbatim("...\n\n\n  ")` remain untouched.
3. **`jsonc-parser` safety with `/*` and `//` inside `overrides[].files` globs:** Pinned by `config.test.ts` testing `.tzonebeautiful.jsonc` containing `// comment` alongside `"src/**/*.tsx"` without corrupting globs.
4. **EOF trailing-newline addition/removal in `computeLineEdits` (`"a\nb"` <-> `"a\nb\n"`):** Pinned by `textEdits.test.ts` asserting `endLine <= originalLineCount - 1` and `applyLineEdits(orig, edits) === formatted`.
5. **`verifyReparse` failure or comment count mismatch inside `formatDocument`:** Pinned by `formatter.test.ts` asserting `{ ok: false, formatted: originalSource, changed: false }` with exact error codes (`POST_FORMAT_PARSE_ERROR`, `COMMENT_INTEGRITY_ERROR`).

---

### File Map
- Create: `package.json`, `tsconfig.base.json`, `vitest.config.ts`
- Create: `schemas/tzonebeautiful.schema.json`
- Create: `packages/core/package.json`, `packages/core/tsconfig.json`, `packages/core/src/index.ts`
- Create: `packages/core/src/doc/types.ts`, `packages/core/src/doc/builders.ts`, `packages/core/src/doc/preserve.ts`, `packages/core/src/doc/printer.ts`
- Create: `packages/core/src/config/types.ts`, `packages/core/src/config/defaults.ts`, `packages/core/src/config/validator.ts`, `packages/core/src/config/loader.ts`, `packages/core/src/config/ignore.ts`
- Create: `packages/core/src/plugin/types.ts`, `packages/core/src/plugin/registry.ts`, `packages/core/src/plugin/formatter.ts`
- Create: `packages/core/src/diff/textEdits.ts`
- Test: `packages/core/test/preserve.test.ts`, `packages/core/test/printer.test.ts`, `packages/core/test/config.test.ts`, `packages/core/test/formatter.test.ts`, `packages/core/test/textEdits.test.ts`

---

### Task 1: Workspace Scaffold, Shared TS Config & JSON Schema

**Files:**
- Create: `package.json`
- Create: `tsconfig.base.json`
- Create: `vitest.config.ts`
- Create: `schemas/tzonebeautiful.schema.json`
- Create: `packages/core/package.json`
- Create: `packages/core/tsconfig.json`
- Create: `packages/core/src/index.ts`

**Interfaces:**
- Produces: workspace `@the-zone-beautiful/core` package entry (`packages/core/src/index.ts`), strict `tsconfig.base.json`, and `schemas/tzonebeautiful.schema.json` matching every key/enum/bound in Spec §3.5.

- [ ] **Step 1: Create `package.json`, `tsconfig.base.json`, `vitest.config.ts`, and `packages/core` manifests**
  - Root `package.json`: `"workspaces": ["packages/*"]`, `"engines": { "node": ">=20.0.0" }`, scripts (`"build": "tsc -b tsconfig.json"`, `"typecheck": "tsc -b --noEmit tsconfig.json"`, `"test": "vitest run"`, `"test:e2e": "npm run test:e2e --workspace=@the-zone-beautiful/vscode-extension"`, `"bench": "vitest bench benchmarks/format.bench.ts"`, `"audit:release": "node scripts/audit-release.mjs"`), devDependencies (`typescript`, `vitest`, `esbuild`, `@types/node`), plus root `tsconfig.json` (`"files": []`, `"references": [...]`) for `tsc -b`.
  - `tsconfig.base.json`: `"strict": true`, `"noUncheckedIndexedAccess": true`, `"exactOptionalPropertyTypes": true`, `"composite": true`, `"declaration": true`, `"declarationMap": true`, `"module": "NodeNext"`, `"moduleResolution": "NodeNext"`, `"target": "ES2022"`.
  - `vitest.config.ts`: `resolve.alias` mapping `@the-zone-beautiful/core`, `@the-zone-beautiful/lang-js`, and `@the-zone-beautiful/lang-web` to their `src/index.ts` sources, and `test.exclude: ["**/node_modules/**", "**/dist/**", "**/test/e2e/**"]`.
  - `packages/core/package.json`: `"name": "@the-zone-beautiful/core"`, `"type": "module"`, `"main": "./dist/index.js"`, `"types": "./dist/index.d.ts"`, `"exports": { ".": { "types": "./dist/index.d.ts", "import": "./dist/index.js" } }`, `"scripts": { "build": "tsc -p tsconfig.json" }`, dependencies `diff`, `ignore`, `jsonc-parser`, `picomatch`, and `@types/diff` in devDependencies. `packages/core/tsconfig.json` extends `../../tsconfig.base.json` with `"rootDir": "src"`, `"outDir": "dist"`.
- [ ] **Step 2: Author `schemas/tzonebeautiful.schema.json`**
  Include JSON Schema draft-07 definitions for all 20 top-level options, all 12 `lineBreaks` keys (`"preserve" | "collapse" | "expand"`), `overrides[]` (`files`, `options` with partial `lineBreaks`), `additionalProperties: false`, and numeric bounds (`tabWidth: 1..16`, `printWidth: 40..300`, `maxBlankLines: 0..5`).
- [ ] **Step 3: Install dependencies and verify toolchain**
  Run: `npm install; npx tsc --noEmit -p packages/core/tsconfig.json; npx vitest --version`
  Expected: `npm install` succeeds with zero `prettier` entries in `package-lock.json`; `tsc` exits `0`.
- [ ] **Step 4: Commit**
  ```bash
  git add package.json package-lock.json tsconfig.base.json vitest.config.ts schemas/tzonebeautiful.schema.json packages/core/package.json packages/core/tsconfig.json packages/core/src/index.ts
  git commit -m "chore: initialize monorepo workspace, core package, and config schema"
  ```

---

### Task 2: Doc IR Types, Builders & `preserveBreak` Primitives

**Files:**
- Create: `packages/core/src/doc/types.ts`
- Create: `packages/core/src/doc/builders.ts`
- Create: `packages/core/src/doc/preserve.ts`
- Test: `packages/core/test/preserve.test.ts`

**Interfaces:**
- Produces:
  - `Doc`, `GroupDoc` (`shouldBreak: boolean`), `IndentDoc`, `DedentDoc`, `AlignDoc`, `LineDoc`, `IfBreakDoc`, `LineSuffixDoc`, `LineSuffixBoundaryDoc`, `BreakParentDoc`, `FillDoc`, `TrimDoc`, `VerbatimDoc`
  - `concat`, `group`, `indent`, `dedent`, `align`, `line`, `softline`, `hardline`, `literalline`, `ifBreak`, `lineSuffix`, `lineSuffixBoundary`, `fill`, `trim`, `verbatim`, `join`
  - `hasLineBreakBetween(source: string, startOffset: number, endOffset: number): boolean`
  - `preserveBreak(mode: LineBreakMode, hasSourceBreak: boolean, fallback?: Doc): Doc`
  - `preserveGroup(mode: LineBreakMode, hasSourceBreak: boolean, contents: Doc, opts?: { id?: symbol }): GroupDoc`

- [ ] **Step 1: Write the failing tests in `packages/core/test/preserve.test.ts`**
  Assert:
  - `hasLineBreakBetween("a\nb", 0, 3) === true`, `hasLineBreakBetween("a\r\nb", 0, 4) === true`, `hasLineBreakBetween("a b", 0, 3) === false`, and out-of-bounds offsets `(-1, 2)` or `(5, 2)` return `false`.
  - `preserveBreak("preserve", true, softline)` equals `hardline`; `preserveBreak("preserve", false, line)` equals `line`.
  - `preserveBreak("collapse", true, softline)` equals `softline`; `preserveBreak("expand", false, softline)` equals `hardline`.
  - `preserveGroup("preserve", true, ["x"]).shouldBreak === true`; `preserveGroup("collapse", true, ["x"]).shouldBreak === false`.
  - `concat(["a", ["b", "c"], "d"])` merges adjacent strings cleanly.
- [ ] **Step 2: Run test to verify it fails**
  Run: `npx vitest run packages/core/test/preserve.test.ts`
  Expected: FAIL with module-not-found / missing export error.
- [ ] **Step 3: Implement `types.ts`, `builders.ts`, and `preserve.ts`**
  Implement exact immutable `Doc` union types from Spec §3.1, array-flattening `concat`, `verbatim(text)`, and `preserveBreak` helpers from Spec §3.2.
- [ ] **Step 4: Run test to verify it passes**
  Run: `npx vitest run packages/core/test/preserve.test.ts`
  Expected: PASS (all assertions green).
- [ ] **Step 5: Commit**
  ```bash
  git add packages/core/src/doc/types.ts packages/core/src/doc/builders.ts packages/core/src/doc/preserve.ts packages/core/test/preserve.test.ts
  git commit -m "feat(core): add Doc IR algebra, builders, and preserveBreak primitives"
  ```

---

### Task 3: Iterative Wadler-Lindig Printer

**Files:**
- Create: `packages/core/src/doc/printer.ts`
- Test: `packages/core/test/printer.test.ts`

**Interfaces:**
- Consumes: `Doc` primitives (`types.ts`, `builders.ts`), `ResolvedConfig` (`config/types.ts`).
- Produces:
  - `PrintOptions`: `{ tabWidth: number; useTabs: boolean; printWidth: number; endOfLine: "lf" | "crlf" | "auto"; maxBlankLines: number; trimTrailingWhitespace: boolean; insertFinalNewline: boolean }`
  - `detectEndOfLine(source: string): "\n" | "\r\n"`
  - `printDocToString(doc: Doc, options: PrintOptions, detectedEol?: "\n" | "\r\n"): string`

- [ ] **Step 1: Write the failing tests in `packages/core/test/printer.test.ts`**
  Test:
  - `group` flat vs break around `printWidth` boundary.
  - `GroupDoc.expandedStates` selecting smallest fitting state.
  - `FillDoc` greedy 3-part alternating `[content, sep, content]` wrapping.
  - `IndentDoc` + `DedentDoc` + `AlignDoc` under `useTabs: true` (`\t` for indents, spaces for `align`) and `useTabs: false`.
  - `IfBreakDoc` referencing `groupId` via `groupModeMap`.
  - `lineSuffix` counting width in `fits()` and flushing `// comment` with a newline before `lineSuffixBoundary` and EOF.
  - `VerbatimDoc` bypassing `maxBlankLines: 1` and `trimTrailingWhitespace: true`.
  - `endOfLine: "auto"` preserving `\r\n` vs `\n` and `insertFinalNewline: true | false`.
  - Deeply nested `indent`/`group` tree (depth `3,000`) completing without `RangeError: Maximum call stack size exceeded`.
- [ ] **Step 2: Run test to verify it fails**
  Run: `npx vitest run packages/core/test/printer.test.ts`
  Expected: FAIL with missing `printer.ts`.
- [ ] **Step 3: Implement iterative printer in `packages/core/src/doc/printer.ts`**
  Implement pre-order break propagation pass, explicit stack command loop, `IndentState` queue, `fits()` with `groupModeMap` and `lineSuffix` buffering, `VerbatimDoc` raw emission, blank-line clamping (`maxBlankLines`), trailing-space trimming, and EOL/final-newline normalization per Spec §3.3.
- [ ] **Step 4: Run test to verify it passes**
  Run: `npx vitest run packages/core/test/printer.test.ts`
  Expected: PASS.
- [ ] **Step 5: Commit**
  ```bash
  git add packages/core/src/doc/printer.ts packages/core/test/printer.test.ts
  git commit -m "feat(core): implement iterative Wadler-Lindig Doc IR printer"
  ```

---

### Task 4: Configuration Schema, Discovery, Validation & Shared `.tzonebeautifulignore`

**Files:**
- Create: `packages/core/src/config/types.ts`
- Create: `packages/core/src/config/defaults.ts`
- Create: `packages/core/src/config/validator.ts`
- Create: `packages/core/src/config/loader.ts`
- Create: `packages/core/src/config/ignore.ts`
- Test: `packages/core/test/config.test.ts`

**Interfaces:**
- Produces:
  - `LineBreakMode`, `LineBreaksConfig`, `ConfigOverrideOptions`, `ZoneBeautifulConfig`, `ResolvedConfig`, `EditorFormattingFallback`
  - `BUILT_IN_DEFAULTS: ZoneBeautifulConfig`
  - `validateConfig(raw: unknown): ZoneBeautifulConfig` (throws typed `ConfigValidationError` on unknown keys, bad enums, out-of-range numbers)
  - `ConfigLoader` class with `resolveConfig(opts: { filePath?: string; workspaceRoot?: string; explicitConfigPath?: string; editorFormatting?: Partial<ZoneBeautifulConfig> }): Promise<{ config: ResolvedConfig; source: "explicit" | "project" | "editor" | "defaults"; configFilePath?: string }>` and `invalidateCache(filePath?: string): void`
  - `IgnoreResolver` class with `isIgnored(filePath: string, opts?: { workspaceRoot?: string; explicitIgnorePath?: string; includeGitIgnore?: boolean }): Promise<boolean>` and `invalidateCache(filePath?: string): void`

- [ ] **Step 1: Write the failing tests in `packages/core/test/config.test.ts`**
  Using temp directories, test:
  - `.tzonebeautiful.jsonc` with `//` comments AND `"files": ["src/**/*.tsx", "vendor/*"]` parsed cleanly via `jsonc-parser`.
  - Two-tier precedence: when `.tzonebeautiful.json` exists, `editorFormatting` (`tabWidth: 2`) is completely ignored; when no project config exists, `editorFormatting` overrides `BUILT_IN_DEFAULTS`; when `explicitConfigPath` is set, it overrides discovered `.tzonebeautiful.json`.
  - `overrides[].files` matches `*.tsx` inside nested `src/components/Button.tsx` relative to config dir (`{ matchBase: true, dot: true }`) and deep-merges `lineBreaks: { jsxElement: "collapse" }` without erasing other `lineBreaks` keys.
  - Invalid key `{ "unknownOption": true }` or `tabWidth: 99` throws `ConfigValidationError`.
  - `IgnoreResolver` matches `.tzonebeautifulignore` rules upward bounded by `workspaceRoot` (Windows `\` paths normalized to `/`), supports `explicitIgnorePath`, and enforces nested `.gitignore` files when `includeGitIgnore: true`.
- [ ] **Step 2: Run test to verify it fails**
  Run: `npx vitest run packages/core/test/config.test.ts`
  Expected: FAIL with missing config modules.
- [ ] **Step 3: Implement `types.ts`, `defaults.ts`, `validator.ts`, `loader.ts`, and `ignore.ts`**
  Use `jsonc-parser` (`parse` with error collection), `picomatch`, `ignore`, and `(configPath, mtimeMs)` caching per Spec §3.5.
- [ ] **Step 4: Run test to verify it passes**
  Run: `npx vitest run packages/core/test/config.test.ts`
  Expected: PASS.
- [ ] **Step 5: Commit**
  ```bash
  git add packages/core/src/config/ packages/core/test/config.test.ts
  git commit -m "feat(core): add config discovery, validation, overrides, and ignore engine"
  ```

---

### Task 5: `LanguagePlugin` Registry & 6-Stage Fail-Closed Orchestrator

**Files:**
- Create: `packages/core/src/plugin/types.ts`
- Create: `packages/core/src/plugin/registry.ts`
- Create: `packages/core/src/plugin/formatter.ts`
- Test: `packages/core/test/formatter.test.ts`

**Interfaces:**
- Consumes: `Doc`, `printDocToString`, `detectEndOfLine`, `ResolvedConfig`.
- Produces:
  - `LanguageId`, `FormatErrorCode`, `FormatError`, `FormatWarning`, `FormatSuccess`, `FormatFailure`, `FormatResult`, `FormatContext`, `ParsedUnit`, `EnclosingRangeMatch`, `LanguagePlugin` (with `async printToDoc(...)` and optional `init?()` / `findEnclosingRange?()`)
  - `FormatterRegistry` (`register(plugin)`, `getByLanguageId(id)`, `getByExtension(filePath)`, `inferLanguageId(filePath)`)
  - `formatDocument(registry: FormatterRegistry, input: { source: string; languageId?: LanguageId; filePath?: string; config: ResolvedConfig }): Promise<FormatResult>`

- [ ] **Step 1: Write the failing tests in `packages/core/test/formatter.test.ts`**
  Test with mock `LanguagePlugin` implementations:
  - Unknown extension/language returns `{ ok: false, changed: false, formatted: source, error: { code: "UNSUPPORTED_LANGUAGE" } }`.
  - `parse` error returns `{ ok: false, changed: false, formatted: original, error: { code: "PARSE_ERROR", line, column } }`.
  - Invalid config via `ConfigLoader` / `validateConfig` surfaces `CONFIG_ERROR` cleanly.
  - `printedCommentCount !== parsed.commentCount` returns `{ ok: false, changed: false, formatted: original, error: { code: "COMMENT_INTEGRITY_ERROR" } }`.
  - `verifyReparse` throw returns `{ ok: false, changed: false, formatted: original, error: { code: "POST_FORMAT_PARSE_ERROR" } }`.
  - `verifyReparse` returning mismatched comment count returns `COMMENT_INTEGRITY_ERROR`.
  - Host plugin calling `await ctx.formatEmbedded(...)` receives `{ ok: false }` on broken embedded input, pushes an `EMBEDDED_PARSE_FALLBACK` warning (with HTML `line`/`column` mapped from `rangeOffset`) onto `ctx.warnings`, and `FormatSuccess.warnings` surfaces it; valid embedded calls force `insertFinalNewline: false` and `effectivePrintWidth = Math.max(40, config.printWidth - baseIndentLevel * config.tabWidth)`.
  - Optional `plugin.init()` runs once (cached) before `parse()`.
- [ ] **Step 2: Run test to verify it fails**
  Run: `npx vitest run packages/core/test/formatter.test.ts`
  Expected: FAIL with missing plugin/formatter modules.
- [ ] **Step 3: Implement `plugin/types.ts`, `plugin/registry.ts`, and `plugin/formatter.ts`**
  Enforce the 6-stage fail-closed pipeline from Spec §3.4 and export all core public APIs from `packages/core/src/index.ts`.
- [ ] **Step 4: Run test to verify it passes**
  Run: `npx vitest run packages/core/test/formatter.test.ts`
  Expected: PASS.
- [ ] **Step 5: Commit**
  ```bash
  git add packages/core/src/plugin/ packages/core/src/index.ts packages/core/test/formatter.test.ts
  git commit -m "feat(core): add LanguagePlugin registry and fail-closed format pipeline"
  ```

---

### Task 6: Minimal-Diff Line-Granular `LineEdit` Engine

**Files:**
- Create: `packages/core/src/diff/textEdits.ts`
- Test: `packages/core/test/textEdits.test.ts`

**Interfaces:**
- Produces:
  - `LineEdit`: `{ startLine: number; startChar: number; endLine: number; endChar: number; newText: string }`
  - `computeLineEdits(original: string, formatted: string): LineEdit[]`
  - `applyLineEdits(original: string, edits: readonly LineEdit[]): string`

- [ ] **Step 1: Write the failing tests in `packages/core/test/textEdits.test.ts`**
  Assert `applyLineEdits(orig, computeLineEdits(orig, fmt)) === fmt` and exact `LineEdit` positions for:
  - Identical strings (`edits.length === 0`).
  - 500-line file where only lines 12 and 410 change (`edits.length === 2`, touching only lines 12 and 410).
  - Adding trailing newline (`"a\nb"` -> `"a\nb\n"`): `endLine === 1`, `endChar === 1`.
  - Removing trailing newline (`"a\nb\n"` -> `"a\nb"`): `endLine <= 2`, valid VS Code bounds.
  - `CRLF` (`\r\n`) edits, `CRLF -> LF` transition, and empty file `"" -> "x\n"`.
  - Standalone `\r` inside line content not treated as line splitter (`/\r\n|\n/`).
- [ ] **Step 2: Run test to verify it fails**
  Run: `npx vitest run packages/core/test/textEdits.test.ts`
  Expected: FAIL with missing `textEdits.ts`.
- [ ] **Step 3: Implement `computeLineEdits` and `applyLineEdits` in `packages/core/src/diff/textEdits.ts`**
  Use `diffLines` (`ignoreWhitespace: false`, `newlineIsToken: false`), map hunk ranges onto `/\r\n|\n/` lines, clamp EOF additions/removals to `originalLines.length - 1`, and merge adjacent delete+insert hunks per Spec §3.6.
- [ ] **Step 4: Run full `packages/core` test suite and build**
  Run: `npx vitest run packages/core; npm run build --workspace=@the-zone-beautiful/core`
  Expected: PASS (all core unit tests and `tsc` declaration emit green).
- [ ] **Step 5: Commit**
  ```bash
  git add packages/core/src/diff/textEdits.ts packages/core/src/index.ts packages/core/test/textEdits.test.ts
  git commit -m "feat(core): add minimal-diff Myers LineEdit engine"
  ```

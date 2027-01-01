# Technical Specification: `the-zone-beautiful` (V1)

## 1. Metadata, Traceability & Toolchain

| Field | Value |
| :--- | :--- |
| **Product** | `the-zone-beautiful` |
| **PRD Reference** | [docs/prd.md](./prd.md) |
| **Repository** | `git@github.com:TZoneDRKN/the-zone-beautiful.git` |
| **Specification Status** | v1.3 (Updated for `0.2.0`: Smart Quotes, Auto Modes, `htmlQuotes`, `quoteProps`, `operatorPosition`) |
| **V1 Target Languages** | `javascript` (`.js`, `.mjs`, `.cjs`), `javascriptreact` (`.jsx`), `typescript` (`.ts`, `.mts`, `.cts`), `typescriptreact` (`.tsx`), `html` (`.html`, `.htm`), `css` (`.css`), `scss` (`.scss`), `json` (`.json`), `jsonc` (`.jsonc`) |
| **V1 Delivery Surfaces** | VS Code Extension (`.vsix`) & Cross-Platform Node.js CLI (`tzone-beautiful` / `tzb`) |

### 1.1 Runtime & Build Toolchain
- **Node.js:** `>= 20.19.0` LTS (baseline verified against Node `v24.15.0` and `npm` `11.12.1`).
- **Workspace Manager:** Native `npm` workspaces (`package.json` `"workspaces": ["packages/*"]`). Internal packages (`core`, `lang-js`, `lang-web`, `cli`) use `"type": "module"` (pure ESM) so ESM-only dependencies such as `parse5` v8 execute natively in Node and the CLI without `ERR_REQUIRE_ESM`.
- **Language & Compiler:** TypeScript `5.x` with `"strict": true`, `"noUncheckedIndexedAccess": true`, `"exactOptionalPropertyTypes": true`, targeting `ES2022` / `NodeNext` internally, bundled to CJS for the VS Code Extension Host and ESM for the CLI.
- **Test Runner:** Vitest (workspace-aware unit, golden fixture, property-based idempotency, and benchmark suites).
- **Bundler & Packager:** `esbuild` (`--external:vscode --platform=node --format=cjs --minify` for the extension, injecting package version at build time via `--define:__EXT_VERSION__=...` so no runtime code ever relies on `import.meta.url` inside CJS bundles) and `@vscode/vsce` (`vsce package --no-dependencies`).
- **Prettier Independence:** Zero `prettier` or `esbenp.prettier-vscode` packages anywhere in `dependencies`, `devDependencies`, or `peerDependencies`.

---

## 2. Monorepo Layout & Dependency Graph

### 2.1 Directory Tree
```text
the-zone-beautiful/
├── .gitignore
├── package.json                       # Root workspace scripts (build, test, typecheck, lint, package)
├── tsconfig.base.json                 # Strict shared TS compiler settings
├── docs/
│   ├── prd.md                         # Approved Product Requirements Document
│   └── spec.md                        # This Technical Specification
├── schemas/
│   └── tzonebeautiful.schema.json     # JSON Schema for .tzonebeautiful.json / .tzonebeautiful.jsonc
├── fixtures/
│   ├── js/                            # Golden input/expected pairs + broken-syntax cases
│   ├── jsx/
│   ├── ts/
│   ├── tsx/
│   ├── html/
│   ├── css/
│   └── scss/
└── packages/
    ├── core/                          # Doc IR, Wadler-Lindig printer, config loader, plugin registry, Myers diff
    ├── lang-js/                       # @babel/parser AST engine for JS, JSX, TS, TSX
    ├── lang-web/                      # parse5 (HTML) + postcss/postcss-scss (CSS, SCSS)
    ├── cli/                           # `tzone-beautiful` / `tzb` CLI binary
    └── vscode-extension/              # VS Code providers, settings sync, OutputChannel, .vsix packaging
        ├── assets/icon.png            # Marketplace icon (>= 128x128 PNG)
        ├── schemas/                   # Build-staged copy of root schemas/tzonebeautiful.schema.json
        ├── CHANGELOG.md
        ├── LICENSE
        └── README.md
```

### 2.2 Acyclic Dependency Graph (DAG)
```text
                    +----------------------+
                    |    packages/core     |
                    |  (Doc IR, Config,    |
                    |   Diff, Registry)    |
                    +----------+-----------+
                               ^
            +------------------+------------------+
            |                                     |
+-----------+------------+            +-----------+------------+
|    packages/lang-js    |            |   packages/lang-web    |
| (@babel/parser engine) |            | (parse5 + postcss-scss)|
+-----------+------------+            +-----------+------------+
            ^                                     ^
            |                                     |
            +------------------+------------------+
                               |
            +------------------+------------------+
            |                                     |
+-----------+------------+            +-----------+------------+
|      packages/cli      |            | packages/vscode-ext    |
|  (tzone-beautiful/tzb) |            |  (DocumentProviders)   |
+------------------------+            +------------------------+
```

**Strict Boundary Rules:**
1. `packages/core` MUST have zero dependencies on any language parser (`@babel/parser`, `parse5`, `postcss`).
2. `packages/lang-web` MUST NEVER import `packages/lang-js`. Embedded `<script>` formatting inside HTML delegates through `FormatContext.formatEmbedded(languageId, code, baseIndentLevel)` provided by `packages/core`.
3. `packages/cli` and `packages/vscode-extension` register `lang-js` and `lang-web` plugins into a `FormatterRegistry` instance at startup (or lazily on first language request).
4. Future V2+ plugins (`lang-json`, `lang-python`, `lang-cst` via `web-tree-sitter` WASM) will plug directly into `packages/core` alongside `lang-js` and `lang-web` without modifying existing consumers.

---

## 3. Core Engine Specification (`packages/core`)

### 3.1 Doc IR Algebra (`packages/core/src/doc/types.ts`)
Every language printer transforms its AST into an immutable `Doc` tree:

```typescript
export type Doc =
  | string
  | readonly Doc[]
  | GroupDoc
  | IndentDoc
  | DedentDoc
  | AlignDoc
  | LineDoc
  | IfBreakDoc
  | LineSuffixDoc
  | LineSuffixBoundaryDoc
  | BreakParentDoc
  | FillDoc
  | TrimDoc
  | VerbatimDoc;

export interface GroupDoc {
  readonly type: "group";
  readonly contents: Doc;
  readonly shouldBreak: boolean;
  readonly id?: symbol;
  readonly expandedStates?: readonly Doc[];
}

export interface IndentDoc {
  readonly type: "indent";
  readonly contents: Doc;
}

export interface DedentDoc {
  readonly type: "dedent";
  readonly contents: Doc;
}

export interface AlignDoc {
  readonly type: "align";
  readonly n: number | string;
  readonly contents: Doc;
}

export interface LineDoc {
  readonly type: "line";
  readonly soft?: boolean;
  readonly hard?: boolean;
  readonly literal?: boolean;
}

export interface IfBreakDoc {
  readonly type: "if-break";
  readonly breakContents: Doc;
  readonly flatContents: Doc;
  readonly groupId?: symbol;
}

export interface LineSuffixDoc {
  readonly type: "line-suffix";
  readonly contents: Doc;
}

export interface LineSuffixBoundaryDoc {
  readonly type: "line-suffix-boundary";
}

export interface BreakParentDoc {
  readonly type: "break-parent";
}

export interface FillDoc {
  readonly type: "fill";
  readonly parts: readonly Doc[];
}

export interface TrimDoc {
  readonly type: "trim";
}

export interface VerbatimDoc {
  readonly type: "verbatim";
  readonly text: string;
}
```

**Builder Primitives (`packages/core/src/doc/builders.ts`):**
- `concat(parts: readonly Doc[]): Doc` (flattens nested arrays and merges adjacent string literals for memory efficiency).
- `group(contents: Doc, opts?: { shouldBreak?: boolean; id?: symbol; expandedStates?: readonly Doc[] }): GroupDoc`
- `indent(contents: Doc): IndentDoc`, `dedent(contents: Doc): DedentDoc`, `align(n: number | string, contents: Doc): AlignDoc`
- `line: LineDoc = { type: "line" }` (renders `" "` in flat mode, `"\n" + indent` in break mode).
- `softline: LineDoc = { type: "line", soft: true }` (renders `""` in flat mode, `"\n" + indent` in break mode).
- `hardline: Doc = [{ type: "line", hard: true }, { type: "break-parent" }]` (always emits newline + indent and propagates break to enclosing groups).
- `literalline: Doc = [{ type: "line", hard: true, literal: true }, { type: "break-parent" }]` (emits raw newline without indent reset/addition; used inside multi-line template literals and verbatim ignore blocks).
- `verbatim(text: string): VerbatimDoc` (marks raw text slices—template literals, `<pre>`/`<textarea>`, `tzone-ignore` blocks—as immutable so `maxBlankLines` collapsing and `trimTrailingWhitespace` NEVER alter their internal whitespace).
- `ifBreak(breakContents: Doc, flatContents?: Doc, opts?: { groupId?: symbol }): IfBreakDoc`
- `lineSuffix(contents: Doc): LineSuffixDoc`, `lineSuffixBoundary: LineSuffixBoundaryDoc`
- `fill(parts: readonly Doc[]): FillDoc`, `trim: TrimDoc`
- `join(separator: Doc, docs: readonly Doc[]): Doc`

### 3.2 Source-Aware `preserveBreak` Primitives
To preserve intentional manual line breaks without regex fragility:

```typescript
export function hasLineBreakBetween(
  source: string,
  startOffset: number,
  endOffset: number
): boolean {
  if (startOffset < 0 || endOffset <= startOffset || endOffset > source.length) {
    return false;
  }
  for (let i = startOffset; i < endOffset; i++) {
    const ch = source.charCodeAt(i);
    if (ch === 10 /* \n */ || ch === 13 /* \r */) {
      return true;
    }
  }
  return false;
}

export function preserveBreak(
  mode: LineBreakMode,
  hasSourceBreak: boolean,
  fallback: Doc = softline
): Doc {
  if (mode === "expand") {
    return hardline;
  }
  if (mode === "preserve" && hasSourceBreak) {
    return hardline;
  }
  return fallback;
}

export function preserveGroup(
  mode: LineBreakMode,
  hasSourceBreak: boolean,
  contents: Doc,
  opts?: { id?: symbol }
): GroupDoc {
  const shouldBreak = mode === "expand" || (mode === "preserve" && hasSourceBreak);
  return group(contents, { shouldBreak, id: opts?.id });
}
```

**Behavior Matrix (Container-Level Expansion):**
- `"preserve"` + `hasSourceBreak === true`: emits `hardline` / `shouldBreak: true` -> **expands the enclosing container so every item prints on its own line** with normalized indentation and trailing commas (predictable output matching `alignObjectProperties` and `singleAttributePerLine`). `hasSourceBreak` MUST be measured strictly across the construct's item region inside delimiters (excluding trailing comments outside items and excluding `>` when `bracketSameLine: true`) to guarantee idempotency.
- `"preserve"` + `hasSourceBreak === false`: emits `fallback` (`softline` or `line`) -> layout stays single-line unless it exceeds `printWidth`.
- `"collapse"`: ignores `hasSourceBreak`, uses `fallback` (`softline`/`line`) -> Prettier-parity collapse when within `printWidth`.
- `"expand"`: always forces `hardline` / `shouldBreak: true` for non-empty constructs.

### 3.3 Iterative Wadler-Lindig Printer (`packages/core/src/doc/printer.ts`)
1. **Break Propagation Pass:** Pre-order traversal over the `Doc` tree propagates `break-parent` and `hard: true` flags upward to enclosing `GroupDoc` nodes so `fits()` checks are `O(width)` rather than backtracking exponentially.
2. **Command Stack & `GroupDoc.expandedStates`:** Uses an explicit array stack of `{ indent: IndentState; mode: "flat" | "break"; doc: Doc }` (preventing call-stack overflow on deeply nested ASTs). When a `GroupDoc` defines `expandedStates`, evaluate states in order using `fits()` until one fits within `printWidth`, falling back to the final state.
3. **`IndentState` & `DedentDoc`:** Tracks `value: number` (visual column width for `printWidth` calculations) and `queue: IndentSegment[]` (`{ type: "indent" } | { type: "stringAlign"; value: string } | { type: "numberAlign"; value: number }`), rendering tabs vs spaces strictly according to `useTabs` and `tabWidth` (with `align` spaces added after tabs when `useTabs: true`). `DedentDoc` pops the most recent `indent` segment from `queue` and recomputes visual column width for its subtree.
4. **`fits(nextCmd, restStack, widthRemaining)` & `IfBreakDoc.groupId`:** Simulates flat rendering from the current column until `widthRemaining < 0`, a forced break is hit, or the group closes. Both the main printer and `fits()` maintain `groupModeMap: Map<symbol, "flat" | "break">` so `ifBreak(..., ..., { groupId })` resolves accurately regardless of nesting.
5. **`FillDoc`:** Evaluates alternating `[content, sep, content, sep, ...]` parts greedily in 3-part lookahead (`content_i + sep_i + content_{i+1}`): if fitting on the current line within `printWidth`, prints `sep_i` flat; otherwise breaks at `sep_i` and advances.
6. **`lineSuffix` Queue:** Trailing comments wrapped in `lineSuffix(...)` are buffered until the next newline, `lineSuffixBoundary`, or EOF. `fits()` counts buffered single-line `lineSuffix` character width on the current line; line-comment (`//`) suffixes force a newline before `lineSuffixBoundary` or EOF so subsequent tokens never get commented out.
7. **Blank Lines, `VerbatimDoc`, & Post-Render Normalization:**
   - **Source Blank-Line Preservation:** Ordered container printers (JS/TS `Program`, `BlockStatement`, `ClassBody`, `ObjectExpression`, `TSInterfaceBody`, `TSTypeLiteral`, `SwitchCase`, JSX sibling children, HTML block children, CSS/SCSS `Root` and rule bodies) inspect source line gaps between sibling nodes and preserve intentional blank lines clamped to `config.maxBlankLines`.
   - **`preserveEdgeBlankLines`:** When `true`, preserves at most `1` blank line immediately after `{` or immediately before `}` inside JS/TS blocks/classes/objects and CSS/SCSS rule bodies; file start (`Program` top) and file end remain trimmed regardless.
   - **`VerbatimDoc` Protection:** `VerbatimDoc` nodes (template literals, `<pre>`/`<textarea>`, `tzone-ignore` slices) emit raw characters directly, bypassing `maxBlankLines` collapsing and `trimTrailingWhitespace`.
   - Strip trailing horizontal whitespace on non-verbatim lines when `trimTrailingWhitespace: true`.
   - Normalize line endings (`\n` vs `\r\n`) according to `endOfLine` (`"auto"` detects first `\r\n` vs `\n` in original source, defaulting to `\n` if single-line).
   - Enforce `insertFinalNewline` (`true` -> exactly one trailing EOL on non-empty files; `false` -> strip trailing EOLs).

### 3.4 `LanguagePlugin` Interface & Fail-Closed Orchestrator
```typescript
export type LanguageId =
  | "javascript"
  | "javascriptreact"
  | "typescript"
  | "typescriptreact"
  | "html"
  | "css"
  | "scss"
  | "sass"
  | "python"
  | "json"
  | "jsonc"
  | (string & {}); // plugins may add languages

export type LineBreakMode = "preserve" | "collapse" | "expand";

export type FormatErrorCode =
  | "UNSUPPORTED_LANGUAGE"
  | "CONFIG_ERROR"
  | "PARSE_ERROR"
  | "POST_FORMAT_PARSE_ERROR"
  | "COMMENT_INTEGRITY_ERROR"
  | "INTERNAL_ERROR";

export interface FormatError {
  readonly code: FormatErrorCode;
  readonly message: string;
  readonly line?: number;
  readonly column?: number;
  readonly languageId?: string;
}

export interface FormatWarning {
  readonly code: "EMBEDDED_PARSE_FALLBACK" | "RANGE_FALLBACK";
  readonly message: string;
  readonly line?: number;
  readonly column?: number;
  readonly languageId?: string;
}

export interface FormatSuccess {
  readonly ok: true;
  readonly formatted: string;
  readonly changed: boolean;
  readonly languageId: LanguageId;
  readonly warnings?: readonly FormatWarning[];
}

export interface FormatFailure {
  readonly ok: false;
  readonly formatted: string; // Always equals original unmodified input
  readonly changed: false;
  readonly error: FormatError;
}

export type FormatResult = FormatSuccess | FormatFailure;

export interface FormatEmbeddedOptions {
  readonly baseIndentLevel?: number | undefined;
  readonly rangeOffset?: number | undefined;
  readonly autoQuoteHints?: AutoQuoteHints | undefined;
  readonly indentOutput?: boolean | undefined;
}

export interface FormatContext {
  readonly source: string;
  readonly filePath?: string;
  readonly languageId: LanguageId;
  readonly config: ResolvedConfig;
  readonly warnings: FormatWarning[];
  readonly autoQuoteHints?: AutoQuoteHints | undefined;
  /** The source is a block inside another document, so its end is not the end of a file. */
  readonly embedded?: boolean | undefined;
  formatEmbedded(
    languageId: LanguageId,
    code: string,
    options?: FormatEmbeddedOptions
  ): Promise<FormatResult>;
}

export interface ParsedUnit<TAst = unknown> {
  readonly ast: TAst;
  readonly commentCount: number;
}

export interface EnclosingRangeMatch {
  readonly startOffset: number;
  readonly endOffset: number;
  readonly isExpressionOnly?: boolean;
  readonly embedded?: {
    readonly languageId: LanguageId;
    readonly startOffset: number;
    readonly endOffset: number;
  };
}

export interface LanguagePlugin<TAst = unknown> {
  readonly id: string;
  readonly languages: readonly LanguageId[];
  /** The language of each file extension the plugin handles. */
  readonly extensions: Readonly<Record<string, LanguageId>>;
  /** For file names that mean another language than their extension. */
  languageForPath?(path: string): LanguageId | undefined;
  init?(): Promise<void>; // Hook for future lazy V2+ WASM grammar loading
  parse(source: string, ctx: FormatContext): ParsedUnit<TAst>;
  printToDoc(
    parsed: ParsedUnit<TAst>,
    ctx: FormatContext
  ): Promise<{
    doc: Doc;
    printedCommentCount: number;
  }>;
  verifyReparse(formatted: string, ctx: FormatContext): { commentCount: number };
  findEnclosingRange?(
    parsed: ParsedUnit<TAst>,
    startOffset: number,
    endOffset: number,
    ctx: FormatContext
  ): EnclosingRangeMatch | null;
}
```

**6-Stage Fail-Closed `format()` Pipeline (`packages/core/src/formatter.ts`):**
1. **Resolve Language & Config:** Determine `LanguageId` (explicit or by file extension) and merge resolved configuration + matching `overrides`. Reject unknown/invalid configs with `CONFIG_ERROR`.
2. **Plugin Init & Input Parse:** Call optional `await plugin.init?.()`, then `plugin.parse(source, ctx)`. Any syntax error throws/returns `PARSE_ERROR` with exact `line`/`column`; `core` aborts and returns `{ ok: false, formatted: source, changed: false, error }`.
3. **AST-to-Doc Printing:** Call `await plugin.printToDoc(parsed, ctx)`. If `printedCommentCount !== parsed.commentCount`, abort immediately with `COMMENT_INTEGRITY_ERROR`.
4. **Doc-to-String Rendering:** Execute `printDocToString(doc, config, detectedEol)`.
5. **Post-Format Re-Parse Guard:** Run `plugin.verifyReparse(formatted, ctx)`. If re-parsing throws or `reparsed.commentCount !== parsed.commentCount`, abort with `POST_FORMAT_PARSE_ERROR` or `COMMENT_INTEGRITY_ERROR` and return original `source` untouched.
6. **Return Result:** Return `{ ok: true, formatted, changed: formatted !== source, languageId, ...(ctx.warnings.length > 0 ? { warnings: ctx.warnings } : {}) }`.

### 3.5 Configuration Discovery, Validation, Ignore & Merge Precedence
```typescript
export interface LineBreaksConfig {
  jsxElement: LineBreakMode;
  jsxAttributes: LineBreakMode;
  objectLiteral: LineBreakMode;
  arrayLiteral: LineBreakMode;
  functionParams: LineBreakMode;
  callArgs: LineBreakMode;
  methodChains: LineBreakMode;
  imports: LineBreakMode;
  ternary: LineBreakMode;
  htmlElements: LineBreakMode;
  htmlAttributes: LineBreakMode;
  cssRules: LineBreakMode;
}

export type ConfigOverrideOptions = Partial<
  Omit<ZoneBeautifulConfig, "overrides" | "lineBreaks">
> & {
  lineBreaks?: Partial<LineBreaksConfig>;
};

export interface ConfigOverrideRule {
  files: string[];
  options: ConfigOverrideOptions;
}

export type QuoteChoice = "double" | "single";
export type QuoteMode = QuoteChoice | "preserve" | "auto";
export type AutoQuoteMode = "file" | "project-majority" | "project-follow";
export type QuoteCategory =
  | "jsImports"
  | "jsStrings"
  | "jsxAttributes"
  | "htmlAttributes"
  | "cssStrings";
export type QuotePropsMode = "preserve" | "as-needed" | "consistent";
export type OperatorPosition = "end" | "start";
export type AutoQuoteHints = Partial<Record<QuoteCategory, QuoteChoice>>;

export interface ZoneBeautifulConfig {
  tabWidth: number;
  useTabs: boolean;
  printWidth: number;
  endOfLine: "lf" | "crlf" | "auto";
  quotes: QuoteMode;
  jsxQuotes: QuoteMode;
  htmlQuotes: QuoteMode;
  autoQuoteMode: AutoQuoteMode;
  quoteProps: QuotePropsMode;
  operatorPosition: OperatorPosition;
  semicolons: "insert" | "remove" | "preserve";
  trailingComma: "all" | "es5" | "none" | "preserve";
  bracketSpacing: boolean;
  bracketSameLine: boolean;
  singleAttributePerLine: boolean;
  arrowParens: "always" | "avoid" | "preserve";
  placeOpenBraceOnNewLine: boolean;
  alignObjectProperties: "none" | "colon" | "value";
  returnParentheses: "auto" | "always" | "omit-single-root";
  htmlWhitespaceSensitivity: "css" | "strict" | "ignore";
  maxBlankLines: number;
  preserveEdgeBlankLines: boolean;
  /** Sorts JS/TS imports. Off by default because it changes the order modules are evaluated in. */
  sortImports: boolean;
  /** With `sortImports`, lets packages be sorted past style imports. */
  sortImportsPastStyles: boolean;
  trimTrailingWhitespace: boolean;
  insertFinalNewline: boolean;
  lineBreaks: LineBreaksConfig;
  overrides?: ConfigOverrideRule[];
}
```

**Discovery, Precedence & Shared Ignore Resolution:**
1. **Explicit `configPath` vs. Automatic Discovery:** If `--config <path>` (CLI) or `theZoneBeautiful.configPath` (VS Code, resolved relative to the active `workspaceFolder` root if relative) is set, load that file with **highest priority**, bypassing automatic upward config discovery. Otherwise, walk upward from `path.dirname(filePath)` checking `.tzonebeautiful.json` then `.tzonebeautiful.jsonc` (parsed via **`jsonc-parser`** declared in `packages/core`'s dependencies—never regex comment stripping, which corrupts globs like `/*` or `//`), stopping at `workspaceRoot` (if provided) or filesystem root.
2. Cache parsed project configs keyed by `(configPath, mtimeMs)` to keep formatting `< 50 ms`; invalidate cache on file watcher events in VS Code.
3. **Two-Tier Formatting Precedence (Exact CLI ↔ VS Code Parity):**
   - **When a project config exists (explicit `configPath` or discovered `.tzonebeautiful.json` / `.tzonebeautiful.jsonc`):**
     `BUILT_IN_DEFAULTS` ← `projectConfig` ← `matchingOverrides` (deep-merging `lineBreaks` rather than overwriting the entire `lineBreaks` object). `overrides[].files` globs match file paths **relative to the config file's directory** using `picomatch` with `{ matchBase: true, dot: true }` (normalized to `/` so patterns like `*.tsx` match nested directories). All VS Code `theZoneBeautiful.*` formatting options are ignored so editor and CLI produce 100% identical output.
   - **When NO project config exists:**
     `BUILT_IN_DEFAULTS` ← `.editorconfig` (`indent_style`, `indent_size`, `tab_width`, `end_of_line`, `max_line_length`, `trim_trailing_whitespace`, `insert_final_newline`) ← `userVSCodeFormattingSettings` ← `workspaceVSCodeFormattingSettings`. VS Code's `editor.tabSize` / `editor.insertSpaces` are NEVER implicitly inherited (defaults remain `tabWidth: 4`, `useTabs: false`).
   - **Operational Extension Settings:** `theZoneBeautiful.enable`, `theZoneBeautiful.debugLogs`, `theZoneBeautiful.configPath`, and `theZoneBeautiful.ignorePath` are operational and always read from VS Code settings regardless of `.tzonebeautiful.json`.
4. **Shared `.tzonebeautifulignore` Engine (`packages/core/src/config/ignore.ts`):**
   - Uses `ignore` (gitignore syntax) walking upward for `.tzonebeautifulignore` (bounded by `workspaceRoot` or overridden via `theZoneBeautiful.ignorePath`, resolved relative to `workspaceFolder` root).
   - Consumed identically by **both** `packages/cli` (alongside `.gitignore` during glob expansion and `--stdin --stdin-filepath`) and `packages/vscode-extension` (skipping ignored files on `Format Document` / `Format on Save` with an informational OutputChannel log).
5. **Validation:** Unknown keys, out-of-range numbers (`tabWidth` outside `1..16`, `printWidth` outside `40..300`, `maxBlankLines` outside `0..5`), or invalid enum literals fail fast with `CONFIG_ERROR`.

### 3.6 Minimal-Diff Line-Granular `TextEdit` Engine (`packages/core/src/diff/textEdits.ts`)
```typescript
export interface LineEdit {
  readonly startLine: number; // 0-based
  readonly startChar: number; // 0-based UTF-16 code unit offset
  readonly endLine: number;
  readonly endChar: number;
  readonly newText: string;
}
```
- Split `original` strictly on `/\r\n|\n/` (matching VS Code's line model; never splitting standalone `\r`) and compute diff hunks (`diffLines` from `diff` with `ignoreWhitespace: false`, `newlineIsToken: false`).
- Walk diff hunks tracking 0-based `origLine` and line lengths (excluding `\r`/`\n` when mapping `endChar`).
- **EOF Trailing-Newline Edge Case:** When adding or removing a trailing EOL at EOF (e.g., `"a\nb"` ↔ `"a\nb\n"`), clamp `endLine` to `originalLineCount - 1` (`original.split(/\r\n|\n/).length - 1`) and `endChar` to that final line's character length so emitted `LineEdit` positions never fall out of VS Code's document range.
- Merge adjacent delete+insert hunks into single `LineEdit` replacements.
- Guarantee: `applyLineEdits(original, computeLineEdits(original, formatted)) === formatted` for every LF, CRLF, CRLF→LF transition, empty-file, and trailing-newline addition/removal case.

---

## 4. JavaScript / JSX / TypeScript / TSX Engine (`packages/lang-js`)

### 4.1 `@babel/parser` Configuration
Plugin selection MUST match language semantics to prevent parse ambiguities:

| `LanguageId` / Extension | Babel Plugins |
| :--- | :--- |
| `javascript` (`.js`, `.mjs`, `.cjs`) | `["jsx", "decorators", "importAttributes", "explicitResourceManagement"]` |
| `javascriptreact` (`.jsx`) | `["jsx", "decorators", "importAttributes", "explicitResourceManagement"]` |
| `typescript` (`.ts`, `.mts`, `.cts`, `.d.ts`, `.d.mts`, `.d.cts`) | `[["typescript", { dts: isDeclarationFile }], "decorators", "importAttributes", "explicitResourceManagement"]` (**NEVER** `"jsx"` — avoids breaking `<TypeAssertion>expr`; pass `{ dts: true }` for `.d.ts`/`.d.mts`/`.d.cts`) |
| `typescriptreact` (`.tsx`) | `["typescript", "jsx", "decorators", "importAttributes", "explicitResourceManagement"]` |

**Common Parser Options:**
- `sourceType`: `"module"` for `.mjs` / `.mts` (so top-level `await` works even when no `import`/`export` exists); `"unambiguous"` for all other extensions.
- `errorRecovery: false` (strict fail-closed syntax checking)
- `ranges: true`
- `tokens: true`
- `attachComment: false` (crucial: prevents Babel's duplicate attachment heuristic)
- `createParenthesizedExpressions: false` (uses `extra.parenthesized` metadata cleanly)
- **Legacy Decorator Fallback:** If parsing throws on `@decorator` syntax with `"decorators"`, retry once with `"decorators-legacy"` before failing with `PARSE_ERROR`. `verifyReparse()` MUST execute the exact same plugin + `decorators-legacy` fallback sequence so valid formatted decorators never fail post-format verification.

### 4.2 Single-Owner Comment Attachment Algorithm
Babel's built-in `attachComment: true` attaches the same comment to both the preceding node's `trailingComments` and the following node's `leadingComments`, causing duplicated comments if printed naively.

`packages/lang-js` runs a deterministic single-owner attachment pass over `ast.comments` paired with `ast.tokens`:
1. Assign every `Comment` object a sequential `id: number` (`0 .. ast.comments.length - 1`).
2. Maintain `printedCommentIds = new Set<number>()` during printing.
3. For each comment `C` with range `[C.start, C.end]`:
   - Locate enclosing AST node `enclosingNode` (smallest node whose `[start, end]` wraps `C`).
   - Determine `precedingNode` (last child of `enclosingNode` ending `<= C.start`) and `followingNode` (first child of `enclosingNode` starting `>= C.end`), plus any tokens from `ast.tokens` falling in `(precedingNode.end, C.start)` or `(C.end, followingNode.start)`.
   - **End-of-line trailing comment:** If `precedingNode` exists on the same line (`precedingNode.loc.end.line === C.loc.start.line`) **and** no separator token (`,`, `;`, `?`, `:`, `=>`, `{`, `(`) lies between `precedingNode.end` and `C.start` that logically binds `C` to `followingNode` (e.g., `foo(a, /* c */ b)` or `a ? /* c */ b : c`), attach `C` as `trailing` to `precedingNode` (printed via `lineSuffix` for `CommentLine`, or inline space for `CommentBlock`).
   - **Leading comment:** Else if `followingNode` exists, attach `C` as `leading` to `followingNode`.
   - **Trailing-of-block / Dangling comment:** Else if `precedingNode` exists, attach `C` as `trailing` to `precedingNode`; otherwise attach `C` as `dangling` on `enclosingNode`. **Every** container/statement AST node (including `ReturnStatement` without argument, `EmptyStatement`, empty parameter/type-parameter lists, empty `{ /* todo */ }`, `[]`, `class Foo { /* empty */ }`, empty `ImportDeclaration` `{ /* c */ }`) MUST emit its `dangling` comments.
4. Every printed comment adds its `id` to `printedCommentIds`. Attempting to print an already-seen `id` throws an internal guard error (caught by fail-closed pipeline). At completion, `printedCommentIds.size === ast.comments.length` is asserted.

### 4.3 Ignore Directives
- **Statement / Node Ignore (`// tzone-ignore`):** When a node's attached `leadingComments` contains a comment whose trimmed body equals `tzone-ignore` (or starts with `tzone-ignore `), print that leading directive comment normally (recording its ID), then emit `verbatim(source.slice(node.start, node.end))` (preserving first-line indentation while keeping internal lines untouched) and mark all `ast.comments` strictly within `[node.start, node.end]` in `printedCommentIds`.
- **JSX Ignore (`{/* tzone-ignore */}`):** Inside `JSXElement` / `JSXFragment` children, a `JSXExpressionContainer` containing a `JSXEmptyExpression` with a `tzone-ignore` comment prints itself normally (recording its directive comment ID) and marks the next non-whitespace JSX sibling node for `verbatim` raw slicing (recording all enclosed comment IDs).
- **Range Ignore (`// tzone-ignore-start` ... `// tzone-ignore-end`):** Pairs matching start/end comments within the same statement/member list, prints both directive comments, emits `verbatim` source lines between them, and marks all enclosed comment IDs as printed. Unmatched `start` without `end` treats the directive as a normal comment (never drops code).

### 4.4 AST-to-Doc Printing Rules & Key Edge Cases

Import sorting (`sortImports`) and its barriers are specified in [designs/0.3.0-sort-imports.md](./designs/0.3.0-sort-imports.md), and `sortImportsPastStyles` in [designs/0.4.0-sort-imports-past-styles.md](./designs/0.4.0-sort-imports-past-styles.md). Blank lines between a comment and the code below it are kept, within `maxBlankLines`.

#### A. JSX Elements, Attributes & `returnParentheses`
Walking the motivating PRD fixture:
```jsx
return <div className={styles.wrapper}>
        {props.children}
        </div>;
```
1. Inspect `JSXElement`:
   - `hasContentBreak = hasLineBreakBetween(source, node.openingElement.end, node.closingElement.start)` -> `true`.
   - `preserveGroup(config.lineBreaks.jsxElement, hasContentBreak, [...])` sets `shouldBreak: true` under `"preserve"`, or leaves `shouldBreak: false` under `"collapse"`.
   - Inside children, normalize JSX indentation (`JSXText` whitespace-only nodes with newlines are collapsed to `hardline`/`softline` separators preserving at most `maxBlankLines` intentional blank lines between sibling elements; meaningful inline text whitespace is preserved faithfully).
2. Inspect `ReturnStatement` whose `argument` is `JSXElement` or `JSXFragment`:
   - `"auto"`: Wrap in `(` ... `)` whenever the printed JSX group breaks across lines (even if the input source omitted outer parentheses, e.g., `return <div>\n  {props.children}\n</div>;` becomes `return (\n    <div>\n        {props.children}\n    </div>\n);`); omit parentheses when the entire `return <div ...>...</div>;` stays flat on one line.
   - `"always"`: Always wrap JSX return expressions in `(` ... `)` when multi-line or single-line.
   - `"omit-single-root"`: Never add outer `(` ... `)` around a single-root JSX return, keeping the opening `<tag` on the same line as `return ` (avoiding JS ASI termination after `return\n`) and indenting the closing tag cleanly at the `return` line level.
3. Attributes (`jsxAttributes`):
   - `hasAttrBreak = hasLineBreakBetween(source, opening.name.end, opening.attributes.at(-1)?.end ?? opening.name.end)` (strictly bounded across attributes so `>` placement under `bracketSameLine` never triggers false self-breaks).
   - If `singleAttributePerLine: true` and the opening tag breaks, every attribute is separated by `hardline`; otherwise `preserveBreak(config.lineBreaks.jsxAttributes, hasAttrBreak, line)`.
   - `bracketSameLine: true` keeps `>` on the last attribute line; `false` puts `>` on a new line aligned with `<tag`.
   - `jsxQuotes`: applies to `StringLiteral` inside `JSXAttribute` using `extra.raw` when `"preserve"`, or safely re-quoting only when round-trip re-parse yields the identical literal string value.

#### B. ASI-Safe `semicolons`, Parenthesization, Literals & Hashbangs
- **Hashbang (`Program.interpreter`):** Emit `#!/...` from `program.interpreter` at line 0 followed by `hardline` before statements/directives.
- **Parenthesization Policy:** Strip redundant user parentheses (`const x = (1 + 2)` -> `const x = 1 + 2`) while strictly enforcing operator/grammar precedence (e.g., `(a + b) * c`, `(() => {})()`, `(a ?? b) || c`, arrow bodies returning object literals `() => ({ a: 1 })`, and `as`/`satisfies` precedence).
- **`StringLiteral` & `TemplateLiteral` Fidelity:** Emit `extra.raw` when `quotes: "preserve"` or for `DirectiveLiteral` (`'use strict'`); when normalizing quotes, re-escape inner quotes and verify decoded string value parity so escape sequences (`\x41`, `\u0041`) are never corrupted. Wrap `TemplateLiteral` quasi slices in `verbatim(...)`.
- **`arrowParens: "preserve"`:** Because Babel does not populate `extra.parenthesized` on single-parameter arrow functions, inspect `ast.tokens` immediately preceding `params[0].start` for `(` to decide whether to preserve `(x) =>` vs `x =>`.
- **`semicolons` (`"insert" | "remove" | "preserve"`):**
  - `"insert"`: Always emit `;` on statements, class properties, and TS `TSInterfaceBody` / `TSTypeLiteral` members where valid.
  - `"remove"`: Omit statement `;` (and TS interface/type-literal `;` when on separate lines; keep `,` or `;` on single-line multiple members), **except** emit a defensive leading `;` whenever the next statement starts with `(`, `[`, `` ` ``, `+`, `-`, `/`, regex literal, or `<` (in `.ts` for `<Type>expr`) and could merge across lines (ASI hazard). Always preserve required `;` inside `for (a; b; c)` headers and required loop-body `EmptyStatement`s (`while (cond);`).
  - `"preserve"`: Inspect whether `source.slice(stmt.end - 1, stmt.end) === ";"` (and TS member terminator). Keep `;` if present in source, omit if absent in source, **while always enforcing ASI safety** by emitting a defensive leading `;` before `(`, `[`, `` ` ``, `+`, `-`, `/`, regex literals, or `<` (in `.ts`) when the previous statement has no `;`.
  - **`EmptyStatement` Idempotency:** Suppress standalone redundant `EmptyStatement`s (which `@babel/parser` creates when re-parsing a defensive `;(fn())`) while keeping required `EmptyStatement` loop bodies (`while (cond);`), ensuring `format(format(";(fn())")) === ";(fn())"`.

#### C. Collections, Functions, Chains, Imports, Ternaries & Braces
- `objectLiteral`, `arrayLiteral`, `functionParams`, `callArgs`, `imports`: All evaluate `hasLineBreakBetween(source, firstItemStartOrDelim, lastItemEnd)` inside delimiters and feed `preserveGroup` + `preserveBreak` (expanding container to 1 item per line under `"preserve"` when any break exists inside the item list).
- `trailingComma`:
  - `"es5"`: Emit trailing `,` on multi-line objects, arrays, and import/export specifiers (never on `RestElement` `...rest` or type parameters where invalid in older syntax).
  - `"all"`: Also emit on multi-line function parameters, call arguments, TS tuple/type parameter lists (still guarding `RestElement` where forbidden in JS/TS syntax).
  - `"none"`: Never emit trailing commas.
  - `"preserve"`: Check source token before closing `}`/`]`/`)` to keep or omit per construct.
- `methodChains`: Detect chains of >= 2 `CallExpression` / `MemberExpression` links (`a().b().c()`). Evaluate `hasLineBreakBetween` across `.` accessors; under `"preserve"`, keep multi-line chains broken at `.` with `indent`, keeping single-line chains flat within `printWidth`.
- `ternary`: Evaluate `hasLineBreakBetween` around `?` / `:`; support nested ternaries cleanly without collapsing intentional multi-line decision trees under `"preserve"`.
- `alignObjectProperties` (`"none" | "colon" | "value"`): When an `ObjectExpression` / `ObjectTypeAnnotation` / `TSInterfaceBody` renders multi-line, partition consecutive simple single-line properties—explicitly **resetting the alignment partition** on blank lines, comments, spread elements (`...x`), shorthand properties (`{ a }`), computed keys (`[k]: v`), or multi-line values—compute max key width per contiguous partition, and pad spaces before `:` (`"colon"` mode) or after `:` (`"value"` mode).
- `placeOpenBraceOnNewLine`: Controls K&R (`fn() {`) vs Allman (`fn()\n{`) for functions, classes, `if`/`else`, loops, `try`/`catch`/`finally`, `switch`, and TS interfaces/namespaces (never applied to object literals `{ a: 1 }`). When `true` (Allman), `else`, `catch`, and `finally` also break onto a new line (`}\nelse\n{`, `}\ncatch (err)\n{`, `}\nfinally\n{`).

---

## 5. Web Languages Engine (`packages/lang-web`)

### 5.1 HTML (`parse5` v8)
1. **Document vs Fragment Heuristic (Token-Aware):**
   - Inspect top-level HTML tokenization (ignoring comments, attribute strings, and `<script>`/`<style>` raw bodies): run `parse()` (full HTML5 document) ONLY if the document starts with `<!doctype` (case-insensitive) or contains a real `<html`, `<head`, or `<body` start tag.
   - Otherwise run `parseFragment(..., { sourceCodeLocationInfo: true })` so component templates / partials (Angular, Vue-like HTML, HTMX fragments) are NEVER wrapped in synthetic `<html><head><body>` tags.
2. **Fail-Closed Parse Error Classification:**
   - Supply `onParseError` callback to `parse5`.
   - Classify structural/fatal syntax errors (e.g., `eof-in-tag`, `eof-in-comment`, `eof-in-script-html-comment-like-text`, `unexpected-character-in-attribute-name`, `missing-end-tag-name`, unclosed/mismatched tags) as `PARSE_ERROR` so malformed HTML fails closed rather than silently mutating broken markup.
   - When checking for unclosed tags via missing `sourceCodeLocation.endTag`, **explicitly exempt**:
     - HTML5 void elements (`area`, `base`, `br`, `col`, `embed`, `hr`, `img`, `input`, `link`, `meta`, `param`, `source`, `track`, `wbr`),
     - SVG / MathML foreign self-closing elements (`/>`),
     - Synthetic `<html>` / `<head>` / `<body>` nodes inserted by `parse()` (where `sourceCodeLocation === undefined`).
     - Note: in HTML5 namespace, `<div />` is NOT self-closing and triggers `PARSE_ERROR` if unclosed. Elements whose closing tag HTML5 allows to omit (such as `<p>`, `<li>`, `<td>`, `<th>`, `<tr>`, `<dt>`, `<dd>`, `<option>`) are accepted, printed with an explicit closing tag, and laid out as if that tag had been written in the source (except in `strict` mode, where trailing whitespace stays inside the element). Every other unclosed non-void element is rejected with `PARSE_ERROR`.
3. **Whitespace, Entities & Tag Semantics (`htmlWhitespaceSensitivity: "css" | "strict" | "ignore"`):**
   - **Raw / Preformatted Tags:** `<pre>`, `<textarea>`, `<code>`, `<kbd>`, `<samp>` preserve internal text, indentation, and newlines verbatim via `verbatim(...)` under all modes.
   - **Entity & Boolean Attribute Fidelity:** Re-escape `&`, `<`, `>` (and quote characters inside attribute values) when serializing `parse5`-decoded text/attribute values so entities like `&lt;`, `&amp;`, `&quot;` round-trip losslessly. Inspect `sourceCodeLocation.attrs[name]` for `=` so boolean attributes (`disabled`) never turn into `disabled=""`.
   - **`"css"` (Default):** Inline tags (`<span>`, `<a>`, `<strong>`, `<em>`, etc.) are whitespace-sensitive—preserving significant separating whitespace without inserting/removing spaces adjacent to inline tags—while block tags (`<div>`, `<section>`, `<p>`, `<ul>`, etc.) freely break and indent.
   - **`"strict"`:** All tags preserve existing adjacency whitespace strictly unless explicit newlines existed in source.
   - **`"ignore"`:** All non-raw tags format and wrap freely without whitespace sensitivity constraints.
   - `lineBreaks.htmlElements` and `lineBreaks.htmlAttributes` inspect `node.sourceCodeLocation` (`startTag.endOffset` to `endTag.startOffset`, and attribute spans) to honor `"preserve" | "collapse" | "expand"`.
   - Honor `bracketSameLine`, `singleAttributePerLine`, `htmlQuotes` (`"double" | "single" | "preserve" | "auto"` on HTML attribute values), and `<!-- tzone-ignore -->` / `<!-- tzone-ignore-start -->`..`<!-- tzone-ignore-end -->`.
4. **Embedded `<script>` and `<style>` Delegation (Partial Fallback Policy):**
   - For `<script>` without external `src`: skip non-JS data/template script types (`application/json`, `application/ld+json`, `importmap`, `speculationrules`, `text/template`, `text/html`). For executable script types (`type="text/typescript"` or `lang="ts"` -> `"typescript"`; default JS / `type="module"` -> `"javascript"`), ignore empty bodies, call `await ctx.formatEmbedded(targetLang, rawContent, { baseIndentLevel })`, and indent the formatted lines inside `<script>...</script>`.
   - For `<style>`: detect `lang="scss"` / `type="text/scss"` -> `"scss"`, otherwise `"css"`, and delegate via `ctx.formatEmbedded(...)`.
   - **Partial Fallback on Embedded Parse Errors:** If an embedded `<script>` or `<style>` block returns `{ ok: false }` (e.g., server-side template interpolation like `{{ var }}` inside `<script>`), preserve ONLY that embedded block's raw body untouched via `verbatim(...)`, push an `EMBEDDED_PARSE_FALLBACK` warning onto `ctx.warnings`, and continue formatting the surrounding HTML document normally.

### 5.2 CSS & SCSS (`postcss` v8 + `postcss-scss`)
- **Parsers:** `postcss.parse` for `.css`, `postcssScss.parse` for `.scss`. Both produce `CssSyntaxError` with exact `line`/`column` on malformed syntax (strict fail-closed).
- **Constructs Covered:**
  - Rules, nested rules, parent selector `&`, comma-separated selector lists (respecting `lineBreaks.cssRules` `"preserve" | "collapse" | "expand"`).
  - Declarations (`prop: value !important`): **always terminate every declaration with `;`** (including the final declaration in a block). Support custom properties (`--var`) and multi-line value lists (`box-shadow`, `font-family`, gradients, CSS grid templates) preserving manual breaks under `"preserve"`.
  - **Raw Value/Selector Comment Preservation & Safe Tokenization:** Read `raws.selector.raw`, `raws.value.raw`, and `raws.params.raw` (falling back to `.selector`/`.value`/`.params`). Use the internal CSS/SCSS tokenizer to preserve comments, balanced `url(...)` values, and `#{...}` interpolation.
  - SCSS-specific: `//` single-line comments, `/* */` block comments, `$variables`, `$maps: (...)`, `@mixin`, `@include`, `@use`, `@forward`, `@if`/`@else`, `@each`, `@for`, `@while`, and `#{...}` interpolations. Under `placeOpenBraceOnNewLine: true`, `@else` breaks onto a new line (`}\n@else\n{`).
  - Options honored: `tabWidth`, `useTabs`, `printWidth`, `quotes`, `placeOpenBraceOnNewLine`, `maxBlankLines`, `preserveEdgeBlankLines`, `/* tzone-ignore */`, and `/* tzone-ignore-start */` .. `/* tzone-ignore-end */`.
- **Re-Parse Guard:** Re-parse output with the same `postcss` / `postcss-scss` parser and verify AST validity + exact comment count parity (including inline comments inside `raws`).

**Indented Sass (`.sass`)** uses its own structural reader instead of `postcss`. It is specified in [designs/0.5.0-indented-sass.md](./designs/0.5.0-indented-sass.md): it changes only indentation, spacing after a colon that already has it, and blank or trailing space, and it refuses output whose nesting or lines differ from the input.

**Python (`packages/lang-python`)** reads source with `web-tree-sitter` and rewrites only whitespace. It is specified in [designs/0.6.0-python.md](./designs/0.6.0-python.md): it refuses output whose tokens, line structure or block nesting differ from the input. Directory runs of the CLI also skip `.venv` and `site-packages`.

---

## 6. CLI Specification (`packages/cli`)

### 6.1 Dependencies & Architecture
- Uses Node built-in `node:util` (`parseArgs`), `fast-glob` for file expansion, and `ignore` for `.gitignore` + `.tzonebeautifulignore` filtering.
- Shares the exact same `FormatterRegistry`, ignore resolver, and config loader from `packages/core` as the VS Code extension.

### 6.2 CLI Interface (`tzone-beautiful` / `tzb`)
```text
Usage: tzone-beautiful [options] [patterns...]

Options:
  -w, --write                  Rewrite formatted files in place
  -c, --check                  Check if files are formatted (exit 1 if changes needed)
      --stdin                  Read code from stdin (requires --stdin-filepath)
      --stdin-filepath <path>  File path used to infer language and config for stdin
      --config <path>          Explicit path to .tzonebeautiful.json
      --cache                  Skip files unchanged since the last clean run
      --cache-location <path>  Path to the cache file (default: .tzonebeautifulcache)
      --init                   Create a starter .tzonebeautiful.json in cwd
      --from-prettier [path]   With --init, migrate options from a JSON/JSONC Prettier config
      --force                  Allow --init to overwrite an existing .tzonebeautiful.json
  -v, --version                Print version (injected at build time)
  -h, --help                   Print help
```

### 6.3 Execution & Exit Codes
- **Flag Validation & Conflicts:**
  - `--write` + `--check` together -> print conflict error to `stderr` and exit `2`.
  - `--stdin` + positional file patterns -> print conflict error to `stderr` and exit `2`.
  - `--stdin` without `--stdin-filepath` -> print error to `stderr` and exit `2`.
- **`--init [--force]`:** Writes a starter `.tzonebeautiful.json` (`tabWidth: 4`, `printWidth: 100`, `quotes: "double"`, `semicolons: "insert"`, `trailingComma: "es5"`, and `lineBreaks` defaults set to `"preserve"`). If `.tzonebeautiful.json` (or `.tzonebeautiful.jsonc`) already exists and `--force` is not passed, refuse to overwrite and exit `2` with an explicit hint.
- **Glob Filtering & Nested Ignore Files:**
  - Directory/glob patterns auto-filter exclusively to supported extensions (`.js`, `.mjs`, `.cjs`, `.jsx`, `.ts`, `.mts`, `.cts`, `.tsx`, `.html`, `.htm`, `.css`, `.scss`, `.sass`, `.py`, `.pyi`, `.pyw`, `.json`, `.jsonc`) so running `tzone-beautiful --check .` never fails on `.md` or `.png` files; explicit unknown file paths passed directly still report `UNSUPPORTED_LANGUAGE` (exit `2`).
  - Dot files and dot folders are included. `.git`, `.hg`, `.svn`, `node_modules`, `dist`, `.yarn`, and `.pnp.*` are skipped during expansion; an explicit file path is always honored.
  - JSONC formatting never adds a trailing comma to a file with a `.json` extension, because the tool that reads it may reject one; `.jsonc` files follow `trailingComma`.
  - If a glob matches 0 supported files, print a `[WARN] No matching supported files found` message to `stderr` and exit `0`.
  - Respect nested `.gitignore` and `.tzonebeautifulignore` files across directory trees; `--stdin --stdin-filepath <path>` also checks `.tzonebeautifulignore` and passes stdin content through unchanged if ignored.
- **No action flag:** If neither `--write`, `--check`, `--stdin`, nor `--init` is passed:
  - For a **single explicit file**, print the formatted result to `stdout` without modifying the file on disk (safe for preview/piping).
  - For **multiple files or globs**, print usage guidance directing the user to `--write` or `--check` (exiting `2` to prevent accidental silent overwrites).
- **Encoding:** Only valid UTF-8 is read. Anything else, from a file or from stdin, is reported as `IO_ERROR` and left byte for byte.
- **Concurrency:** Process files in bounded async batches (`Promise.all` with concurrency 16) skipping unchanged writes (`result.changed === false`) to preserve file mtimes.
- **Exit Codes:**
  - `0`: Success (all files formatted or already compliant, 0 matching glob files with warning, or `--init` succeeded). Embedded HTML fallback warnings emit `[WARN] <file>:<line>:<col> ...` to `stderr` while still exiting `0` when the surrounding HTML is compliant/formatted.
  - `1`: `--check` found one or more files needing formatting (lists offending relative paths to `stdout`).
  - `2`: Invalid/conflicting CLI flags, `--init` target already exists without `--force`, missing `--stdin-filepath` with `--stdin`, multiple files without action flag, `CONFIG_ERROR`, `IO_ERROR`, or `PARSE_ERROR` (details printed cleanly to `stderr`).

---

## 7. VS Code Extension Specification (`packages/vscode-extension`)

### 7.1 Extension Manifest (`packages/vscode-extension/package.json`)
- `"publisher": "TZoneDRKN"`
- `"name": "the-zone-beautiful"`
- `"displayName": "The Zone Beautiful"`
- `"engines": { "vscode": "^1.85.0" }`
- `"main": "./dist/extension.js"`
- **Lazy Activation Events:**
  - `onLanguage:javascript`, `onLanguage:javascriptreact`, `onLanguage:typescript`, `onLanguage:typescriptreact`, `onLanguage:html`, `onLanguage:css`, `onLanguage:scss`, `onLanguage:sass`, `onLanguage:python`, `onLanguage:json`, `onLanguage:jsonc`
  - `onCommand:theZoneBeautiful.formatDocument`
  - `onCommand:theZoneBeautiful.setDefaultFormatter`
  - `onCommand:theZoneBeautiful.createConfigFile`
  - `onCommand:theZoneBeautiful.showOutput`
  - `onCommand:theZoneBeautiful.resetQuotePreferences`
- **Contributions:**
  - `contributes.configuration`: All V1 formatting options (`theZoneBeautiful.*` and `theZoneBeautiful.lineBreaks.*`) plus operational extension settings (`theZoneBeautiful.enable`, `theZoneBeautiful.debugLogs`, `theZoneBeautiful.configPath`, `theZoneBeautiful.ignorePath`).
  - `contributes.jsonValidation`: Maps `fileMatch: [".tzonebeautiful.json", ".tzonebeautiful.jsonc"]` to `./schemas/tzonebeautiful.schema.json`, or to `tzonebeautiful.schema.pt-br.json` when the display language is `pt-br` (the URL is a `package.nls` placeholder). Settings descriptions are translated the same way; notifications and quick picks use `vscode.l10n` with `l10n/bundle.l10n.pt-br.json`. Formatter error details stay in English.
  - `contributes.commands`: Five user-facing commands listed above.

### 7.2 Formatting Providers & Range Formatting
1. **`DocumentFormattingEditProvider`:**
   - Registered for all 10 supported `languageId`s.
   - Checks `theZoneBeautiful.enable` first. For non-`file:` / `untitled` documents, skips filesystem config/ignore discovery and formats using VS Code `theZoneBeautiful.*` settings (unless explicit `configPath` is configured). For `file:` URIs, resolves `workspaceRoot` via `vscode.workspace.getWorkspaceFolder(document.uri)` (multi-root safe) and checks `.tzonebeautifulignore` first; if ignored, logs debug info (when `debugLogs` is enabled) and returns `[]` cleanly.
   - Resolves config (`theZoneBeautiful.configPath` highest priority if set, else nearest `.tzonebeautiful.json`/`.jsonc` exclusively if present, else `theZoneBeautiful.*` formatting settings — never inheriting `editor.tabSize`), calls `formatDocument(document.getText(), ctx)`.
   - On `ok: true` and `changed: true`: converts `computeLineEdits(original, formatted)` into minimal `vscode.TextEdit[]` ranges, clears any active parse-error status bar warning, and logs any `warnings` (such as embedded HTML fallback) to OutputChannel.
   - On `ok: false`: returns `[]` (never alters editor buffer), logs structured `[ERROR] <file>:<line>:<col> <code> - <message>` to `"The Zone Beautiful"` `OutputChannel`, and updates status bar item (`$(warning) The Zone Beautiful: Parse error` — automatically cleared when switching active editors via `onDidChangeActiveTextEditor` or on the next clean format).
2. **`DocumentRangeFormattingEditProvider`:**
   - Checks `.tzonebeautifulignore` first (for `file:` URIs); if ignored, returns `[]`.
   - Parses the full document via `plugin.parse` and calls `plugin.findEnclosingRange(parsed, startOffset, endOffset, ctx)` to automatically snap/expand partial selections outward to the smallest enclosing complete AST statement, declaration, rule, or HTML embedded `<script>`/`<style>` block. In JSON and JSONC the selection snaps to the smallest enclosing object or array.
   - **Base Indentation & `printWidth` Preservation:** Takes the literal whitespace of the line the enclosing node starts on (for an embedded `<script>`/`<style>`, the line of its opening tag, plus one level) and formats the extracted slice with it as base indentation, which counts toward `printWidth`. The first line is left where it is, so the block aligns with it in every language (wrapping expression-only slices like `{ a: 1 }` in a synthetic expression marker internally when re-parsing/printing so `{ a: 1 }` is never misinterpreted as a `BlockStatement`), re-applies `baseIndent` to lines 2..N, and emits minimal `TextEdit`s strictly inside `[enclosing.startOffset, enclosing.endOffset]`.
   - If the surrounding context has fatal syntax errors or cannot cleanly snap to a valid AST node, logs info to OutputChannel and returns `[]` (fail-closed).
3. **`Set as Default Formatter` Command:**
   - Prompts the user via `vscode.window.showQuickPick` (`"Workspace Settings"` vs. `"Global User Settings"`) and sets `"editor.defaultFormatter": "TZoneDRKN.the-zone-beautiful"` across all 11 supported language blocks (`[javascript]`, `[javascriptreact]`, `[typescript]`, `[typescriptreact]`, `[html]`, `[css]`, `[scss]`, `[sass]`, `[python]`, `[json]`, `[jsonc]`).

### 7.3 Config Watching & Extension Bundling
- **Watcher:** `vscode.workspace.createFileSystemWatcher("**/.tzonebeautiful.{json,jsonc}")` and `**/.tzonebeautifulignore` invalidate `core`'s config/ignore caches on create/change/delete; `vscode.workspace.onDidChangeConfiguration` clears resolved VS Code setting snapshots.
- **Bundling (`packages/vscode-extension/esbuild.config.mjs`):**
  - Entry: `src/extension.ts` -> `dist/extension.js`
  - Flags: `--bundle --platform=node --format=cjs --external:vscode --minify --define:__EXT_VERSION__='"..."'` (zero runtime `import.meta.url` usage).
  - Pre-package staging script copies `schemas/tzonebeautiful.schema.json` and `schemas/tzonebeautiful.schema.pt-br.json` into `packages/vscode-extension/schemas/` (and verifies `README.md`, `CHANGELOG.md`, `LICENSE`, `assets/icon.png` exist inside `packages/vscode-extension/`).
- **`.vscodeignore`:** Excludes `src/`, `test/`, `node_modules/`, `tsconfig.json`, `esbuild.config.mjs`, `vitest.config.*`, `*.tsbuildinfo`, `*.map`, `fixtures/`, `docs/`, `*.vsix`.
- **Packaging Check:** Running `vsce package --no-dependencies` inside `packages/vscode-extension/` must produce an archive `<= 3 MB`, verified with `vsce ls` to contain only `dist/extension.js`, `package.json`, `README.md`, `CHANGELOG.md`, `LICENSE`, `assets/icon.png` (`>= 128x128` PNG), `THIRD_PARTY_NOTICES.txt`, `package.nls.json`, `package.nls.pt-br.json`, `l10n/bundle.l10n.pt-br.json`, `schemas/tzonebeautiful.schema.json`, and `schemas/tzonebeautiful.schema.pt-br.json`.

---

## 8. Testing, Invariants & Benchmarking Specification

### 8.1 Test Pyramid (Vitest)
1. **Unit Tests (`packages/core`, `lang-js`, `lang-web`, `cli`):**
   - `Doc IR` edge cases (`align`, `lineSuffix`, `fill`, `preserveBreak` under all 3 modes, `maxBlankLines`, CRLF/LF).
   - `computeLineEdits` round-trip fuzzing across random multi-line mutations.
   - Config upward walk, mtime caching, override globs, validation rejections.
2. **Golden Regression Fixtures (`fixtures/<lang>/`):**
   - Pairs of `input.<ext>` + `expected.<ext>` (+ optional `config.json`) covering every language, rule toggle, `"preserve"` vs `"collapse"` vs `"expand"`, ignore directives, and embedded HTML `<script>`/`<style>`.
3. **Automated Invariant Property Suite (Runs Across ALL Fixtures):**
   - **Idempotency:** `format(format(F, C), C) === format(F, C)` for `"preserve"`, `"collapse"`, and `"expand"` configs.
   - **Comment Preservation:** Count and normalized text of comments in `format(F, C)` matches input `F` (when no invalid comments exist).
   - **EOL Preservation:** Duplicating every fixture with `\r\n` under `endOfLine: "auto"` guarantees zero mixed `\n`/`\r\n` leaks.
   - **Fail-Closed Broken Syntax Suite:** Every language has malformed inputs (`const x = ;`, unclosed `<div>`, unclosed CSS `{`, malformed `<script>`) verified to return `{ ok: false, changed: false }`.
4. **CLI Integration Suite:**
   - Spawns compiled CLI in temp directories verifying exit codes (`0`, `1`, `2`), `--write`, `--check`, `--stdin --stdin-filepath`, single-file `stdout` default, `.gitignore`/`.tzonebeautifulignore` filtering, `[WARN]` stderr output on embedded HTML fallback (exit `0`), and `--init`.
5. **VS Code Extension Host & `.vsix` Audit:**
   - `@vscode/test-electron` smoke test running `executeFormatDocumentProvider` on `.jsx`, `.tsx`, `.html`, `.css`, `.scss` verifying minimal `TextEdit` ranges (e.g., 2 dirty lines in a 500-line file emit edits only for those lines).
   - Automated package audit verifying zero `prettier` references in `package.json` / `package-lock.json` and `.vsix` size `<= 3 MB`.

### 8.2 Performance Benchmark Harness
- Vitest/Node benchmark formatting representative 1,000-line `.tsx`, `.ts`, `.html`, `.scss`, and `.jsonc` files over 50 iterations after warmup.
- Acceptance target: `p95 <= 50 ms` per 1,000-line file. Shared CI runners pause unpredictably, so a case passes when any of up to 5 rounds of 50 iterations, 2 s apart, meets the target; a real slowdown misses it in every round.

---

## 9. Finalized Design Decisions & Technical Risk Mitigations

All V1 design edge cases have been resolved and locked into this specification:

| # | Area | Finalized Decision |
| :--- | :--- | :--- |
| **1** | **Naming & Identity** | Unified `tzone` prefix: `.tzonebeautiful.json` / `.tzonebeautiful.jsonc`, `.tzonebeautifulignore`, `schemas/tzonebeautiful.schema.json`, CLI `tzone-beautiful` (alias `tzb`), directives `tzone-ignore` / `tzone-ignore-start..end`, VS Code Marketplace identity `TZoneDRKN` / `the-zone-beautiful` / `The Zone Beautiful`, settings namespace `theZoneBeautiful.*`. |
| **2** | **Embedded `<script>` / `<style>` Fallback** | Partial fallback: invalid embedded blocks stay raw/untouched with a warning (`EMBEDDED_PARSE_FALLBACK`); valid surrounding HTML still formats cleanly. CLI emits `[WARN]` to `stderr` with exit code `0`. |
| **3** | **`returnParentheses: "auto"`** | Wraps multi-line JSX in `return (\n...\n);` even if original source omitted outer parens; omits parens when single-line. |
| **4** | **Config Precedence** | When `.tzonebeautiful.json` / `.tzonebeautiful.jsonc` exists, it overrides all formatting rules (100% CLI ↔ VS Code parity). Operational VS Code settings (`enable`, `debugLogs`, `configPath`, `ignorePath`) always read from VS Code. Without project config, only `theZoneBeautiful.*` / defaults (`tabWidth: 4`, `useTabs: false`) apply—never `editor.tabSize`. |
| **5** | **Shared `.tzonebeautifulignore`** | Enforced consistently by both the CLI and the VS Code extension. |
| **6** | **Range Formatting** | Automatically snaps/expands partial selections to the nearest enclosing complete AST statement or rule; fails closed (`[]`) if surrounding syntax is broken. |
| **7** | **HTML Whitespace Sensitivity** | Exposed as `htmlWhitespaceSensitivity: "css" | "strict" | "ignore"` with `"css"` default (inline tags preserve separating whitespace; block tags break/indent freely). |
| **8** | **`semicolons: "preserve"` ASI Safety** | Preserves original presence/absence of `;` while emitting defensive leading `;` before `(`, `[`, `` ` ``, `+`, `-`, `/` when preceded by a semicolon-less statement. |
| **9** | **`alignObjectProperties` Boundaries** | Aligns contiguous simple single-line properties only; resets partitions on blank lines, comments, spreads (`...x`), shorthands (`{ a }`), computed keys, and multi-line values. |
| **10** | **Ignore Directives Coverage** | Single-node `tzone-ignore` and block `tzone-ignore-start`..`tzone-ignore-end` supported uniformly across JS/TS, HTML, and CSS/SCSS (plus `{/* tzone-ignore */}` in JSX). |
| **11** | **Default `tabWidth` & CLI Default** | Global default `tabWidth: 4`. CLI without `--write`/`--check` prints formatted single-file output to `stdout` (non-destructive) and exits `2` with usage guidance for multi-file patterns. |
| **12** | **Container-Level `preserveBreak`** | Under `"preserve"`, any intentional line break inside a multi-item delimiter list expands the container cleanly to 1 item per line (matching `alignObjectProperties` and `singleAttributePerLine`). |
| **13** | **`preserveEdgeBlankLines` Scope** | Preserves up to `1` blank line immediately after `{` or before `}` inside JS/TS blocks/classes/objects and CSS/SCSS rules; top and bottom of files remain trimmed. |
| **14** | **HTML `htmlQuotes` & CSS `;`** | HTML attributes honor `htmlQuotes` (`"double" \| "single" \| "preserve" \| "auto"`, default `"double"`, independent of JS/CSS `quotes`) with fewest-escapes selection; CSS/SCSS always terminates every declaration (including the last) with `;` and preserves `@charset "..."` double quotes. |
| **15** | **JS Parens & Allman Branches** | Strip redundant user parentheses in JS/TS while strictly preserving operator/grammar precedence; under `placeOpenBraceOnNewLine: true` (Allman), `else`, `catch`, `finally`, and SCSS `@else` break onto a new line (`}\nelse`). |
| **16** | **CLI Globs, Flags & `--init`** | Broad globs auto-filter to V1 extensions (exit `0` + warning if 0 match); `--write` + `--check` conflict (exit `2`); `--stdin` + file patterns conflict (exit `2`); `--init` refuses overwrite unless `--force` is passed; `--stdin --stdin-filepath` honors `.tzonebeautifulignore`. |
| **17** | **VS Code `configPath` & Default Formatter** | Explicit `theZoneBeautiful.configPath` overrides automatic `.tzonebeautiful.json` discovery; `Set as Default Formatter` prompts Workspace vs. Global User settings across all 10 supported languages. |

---

## 10. v0.2.0 Specification Addendum & Versioning

- **Synchronized SemVer (`x.x.x`):** Root `package.json`, all workspace `packages/*/package.json`, `CORE_VERSION`, `LANG_JS_VERSION`, `LANG_WEB_VERSION`, and `packages/vscode-extension/CHANGELOG.md` MUST match an identical `MAJOR.MINOR.PATCH` string (verified by `scripts/audit-release.mjs`).
- **Configurable Indentation & Spacing:** `tabWidth` (`1..16`, default `4`), `useTabs` (`boolean`, default `false`), and `overrides` globs allow per-language or per-directory indentation (e.g., `2` spaces for `.jsx`/`.tsx`, `4` for `.ts`, or custom team styles) in `.tzonebeautiful.json` / `.tzonebeautiful.jsonc` and VS Code settings.
- **Smart Fewest-Escapes Quotes (`quotes`, `jsxQuotes`, `htmlQuotes`):**
  - When converting quotes (`"double"`, `"single"`, or resolved `"auto"`), strings/attributes containing the target quote and not the alternate keep the alternate delimiter (`'" "'` stays `'" "'` under `"double"`, `"don't"` stays `"don't"` under `"single"`). JSX string attributes containing both `"` and `'` or mixed entities are preserved verbatim without emitting invalid `\"` / `\'` escapes.
  - `quotes` governs JS/TS literals, `import`/`export` module specifiers, `{...}` expressions inside JSX, embedded `<script>`/`<style>`, and CSS/SCSS strings; `jsxQuotes` governs direct `JSXAttribute` string values; `htmlQuotes` governs HTML element attributes.
- **`"auto"` Quote Mode & `autoQuoteMode`:** Supports `"file"` (default; first unambiguous string per category in file order anchors that category), `"project-majority"` (bounded workspace scan respecting `.gitignore`, `.tzonebeautifulignore`, and `.tzonebeautiful.json` `overrides`), and `"project-follow"` (VS Code tracks open document anchors and persists intentional anchor changes per category in `context.workspaceState`, resettable via `The Zone Beautiful: Reset Learned Quote Preferences`; CLI falls back to `"project-majority"`). Neutral forced-opposite strings are excluded from anchor/majority detection.
- **`quoteProps` & `operatorPosition`:**
  - `quoteProps` (`"preserve" | "as-needed" | "consistent"`, default `"preserve"`) normalizes non-computed, non-shorthand `ObjectExpression` `Identifier` / `StringLiteral` keys prior to `alignObjectProperties` width calculation.
  - `operatorPosition` (`"end" | "start"`, default `"end"`) controls operator placement for wrapped JS/TS `BinaryExpression` / `LogicalExpression` chains while preserving explicit per-operator manual line breaks.
- **Future Releases:** See [docs/roadmap.md](./roadmap.md) for the next enhancements and V2+ modular language targets.

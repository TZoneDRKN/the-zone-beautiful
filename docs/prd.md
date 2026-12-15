# Product Requirements Document (PRD): `the-zone-beautiful`

## 1. Overview & Metadata

| Field | Value |
| :--- | :--- |
| **Product Name** | `the-zone-beautiful` |
| **Repository** | `git@github.com:TZoneDRKN/the-zone-beautiful.git` |
| **Document Status** | Approved v1.2 (Spec Review Aligned) |
| **Target Platforms** | VS Code Extension (VS Code Marketplace) & Cross-Platform Node.js CLI |
| **License Target** | MIT (Open Source) |

`the-zone-beautiful` is an independent, multi-language code formatter, CLI, and VS Code extension engineered from the ground up with **zero runtime dependency on Prettier**. It combines Prettier-grade AST determinism and syntax safety with developer-controlled line-break preservation and granular per-language customization under a single configuration schema.

---

## 2. Problem Statement & Motivation

### 2.1 Intentional Layout Erasure
Modern opinionated formatters—most notably Prettier, Biome, and Black/Ruff—enforce aggressive single-line collapsing whenever an expression fits within `printWidth`. In day-to-day editor workflows (`Format on Save`), this frequently destroys deliberate vertical formatting chosen by the author for readability.

A concrete recurring failure mode in JSX/TSX:

```jsx
// Author's intentional structure (only indentation needs cleanup)
<div className={styles.wrapper}>
        {props.children}
        </div>;
```

Saving the file with Prettier collapses it into:

```jsx
<div className={styles.wrapper}>{props.children}</div>;
```

The developer wants the formatter to normalize indentation, whitespace, quotes, trailing commas, and semicolons—**not** erase deliberate vertical structure. Turning formatting off completely forfeits all automated hygiene; leaving Prettier on creates constant friction.

### 2.2 Ecosystem Fragmentation & Runtime Setup Friction
Developers working across multiple languages inside one repository must typically install, configure, and reconcile unrelated formatters with conflicting philosophies, disparate config files, and external local runtime prerequisites (such as local Python interpreters, Rust toolchains, or native formatter binaries).

---

## 3. Product Vision & Philosophy

**Core Principle: "Opinionated safety, unopinionated layout."**

`the-zone-beautiful` rejects the false dichotomy between rigid opinionation and unsafe regex-based beautifiers:
- **Deterministic & Syntax-Safe:** Every language uses a real parser (AST or lossless CST) feeding a Wadler-style Document Intermediate Representation (`Doc IR`) with strict fail-closed re-parse verification.
- **Layout Respectful by Default:** Structural constructs default to `"preserve"` mode—keeping intentional manual line breaks intact while cleaning indentation, spacing, quotes, semicolons, and trailing commas—while allowing `"collapse"` (Prettier-style) or `"expand"` per construct.
- **One Config, Zero External Setup:** A single `.tzonebeautiful.json` (plus VS Code settings) governs all supported languages in one universal `.vsix` package and matching CLI, requiring no external language runtimes on the user's machine.

---

## 4. Competitive & Open-Source Landscape

The architecture and product positioning of `the-zone-beautiful` are informed by current open-source formatters:

| Project | Core Architecture | Customization Stance | Multi-Language Model | Key Takeaway for `the-zone-beautiful` |
| :--- | :--- | :--- | :--- | :--- |
| **Prettier** (`prettier/prettier`) | JavaScript + `@babel/parser` / language parsers + Wadler `Doc IR` | Extremely low; actively rejects new style options to prevent bikeshedding | Built-in Web/JS parsers + JS plugin API | Proves `AST -> Doc IR -> String` reliability, comment attachment patterns, and minimal-option pain points |
| **Biome** (`biomejs/biome`) | Rust + `rowan` lossless CST + Wadler `Doc IR` | Low; explicitly mirrors Prettier's opinionated option set (~97% parity) | Monolithic Rust crates (JS/TS/JSON/CSS/GraphQL) | Shows value of lossless syntax fidelity and fast feedback, but keeps Prettier's collapsing rigidity |
| **Oxfmt / Oxc** (`oxc-project/oxc`) | Rust + `oxc_parser` + Wadler `Doc IR` | Low-to-moderate; tracks Prettier parity with limited wrap flags (e.g., `objectWrap`) | JS/TS/JSX/TSX + Web ecosystem | Demonstrates strong demand for granular wrap preservation (`objectWrap`, `arrayWrap`, chains) |
| **dprint** (`dprint/dprint`) | Rust core + `dprint-core` Print Items IR | High; embraces fine-grained per-language style options | Modular WASM & stdio process plugins under `dprint.json` | Validates unified multi-language config + modular plugin boundary and high customizability |
| **Topiary** (`tweag/topiary`) | Rust + `web-tree-sitter` / Tree-sitter CST + declarative `.scm` queries | Query-driven per grammar | Language-agnostic CST queries | Proves Tree-sitter WASM scales cleanly across backend/systems languages, though weak on JS/TS ASI & JSX inline text nuances |
| **Ruff** (`astral-sh/ruff`) | Rust binary / `@astral-sh/ruff-wasm-web` | Low (Black-compatible formatting) | Python-only | Proves VS Code extensions can support Python zero-setup via bundled WASM/binaries without requiring local `python` installed |

### Positioning Gap
- **Prettier / Biome / Oxfmt** optimize for uniformity and collapse author line breaks.
- **dprint** offers high configurability and plugins, but still requires assembling separate community/process plugins and lacks first-class VS Code Web/Node AST preservation semantics for JSX/HTML/SCSS out of the box.
- **`the-zone-beautiful`** delivers a cohesive, single-install VS Code extension and CLI built natively around `"preserve" | "collapse" | "expand"` layout modes, with specialized AST safety for Web/JS in V1 and modular WASM expansion for polyglot languages in V2+.

---

## 5. Target Users & Personas

1. **Solo Full-Stack / Frontend VS Code Developer**
   - Uses `Format on Save` (`Ctrl+S`) constantly in React/TypeScript/HTML/SCSS projects.
   - Wants clean indentation, consistent quotes, and semicolons without losing deliberate multi-line JSX, object, or method-chain organization.
2. **Engineering Team Standardizing Across Editor & CI**
   - Shares a committed `.tzonebeautiful.json` at the repo root so every contributor gets identical output in VS Code and via CLI `--check` in GitHub Actions or pre-commit hooks.
3. **Polyglot Developer Seeking Zero-Setup Consolidation**
   - Prefers one lightweight, reliable VS Code extension that handles frontend languages impeccably today and expands cleanly to JSON, Python, and systems/JVM/.NET/Ruby languages without installing external runtimes.

---

## 6. Non-Negotiable Core Invariants

1. **Zero Prettier Dependency:** Never import `prettier`, shell out to `prettier`, or wrap `esbenp.prettier-vscode`. All `Doc IR` layout logic and printers belong exclusively to `the-zone-beautiful`.
2. **Intentional Line-Break Preservation (`preserve` Default):** Multi-line constructs written by the user stay multi-line under `"preserve"` mode (with normalized indentation, spacing, quotes, semicolons, and trailing commas). Single-line constructs fitting within `printWidth` stay single-line.
3. **Strict Idempotency:** For any supported input `S` and valid config `C`, `format(format(S, C), C) === format(S, C)` MUST always hold.
4. **Syntax-Safe Fail-Closed Guard:** Never corrupt source code. If input fails to parse, or if formatted output fails a mandatory post-format re-parse check, abort formatting, return zero edits (`[]`), and emit a clear diagnostic to the VS Code OutputChannel / CLI `stderr`.
5. **Comment Integrity:** Every leading, trailing, inline, dangling, and JSX/HTML/CSS comment MUST be preserved at its semantic position—never dropped, duplicated, or corrupted.
6. **Zero External Runtime Dependencies:** Published `.vsix` and CLI run purely in Node.js / WASM; end users NEVER need `python`, `rustfmt`, `clang-format`, or OS-specific native binaries installed.
7. **Minimal-Diff Editor Edits:** VS Code document formatting MUST compute a line-granular diff and emit minimal `TextEdit` ranges so cursor position, selections, folds, and breakpoints remain intact.

---

## 7. Scope Definition

### 7.1 V1 In-Scope Languages
- **JavaScript:** `.js`, `.mjs`, `.cjs`
- **JSX:** `.jsx`
- **TypeScript:** `.ts`, `.mts`, `.cts`
- **TSX:** `.tsx`
- **HTML:** `.html`, `.htm` (including embedded `<script>` and `<style>` blocks)
- **CSS:** `.css`
- **SCSS:** `.scss`

### 7.2 V1 In-Scope Product Surfaces
- **VS Code Extension:** `DocumentFormattingEditProvider`, `DocumentRangeFormattingEditProvider`, full `contributes.configuration` schema, commands, OutputChannel diagnostics, and `.vsix` packaging.
- **Lean CLI:** `tzone-beautiful` binary (alias `tzb`) supporting `--write`, `--check`, `--stdin`, `--stdin-filepath`, `--config`, `--init`, `--version`, `--help`.

### 7.3 V1 Explicit Non-Goals
- Indented `.sass` syntax (deferred beyond V1; V1 covers curly-brace `.scss` and `.css`).
- JSON / JSONC, Python, Rust, Java, C#, C++, C, and Ruby (deferred to V2+ modular waves).
- Linting, static analysis, or semantic AST code rewrites (e.g., transforming `var` to `const`, removing unused imports).
- Loading or executing third-party Prettier plugins.
- CLI watch mode, background daemon servers, or distributed build caches.
- Implicitly reading `.prettierrc` or `.editorconfig` without explicit future opt-in.

### 7.4 Anti-Goals
- Never silently swallow syntax errors or emit partially formatted broken files.
- Never force single-line collapsing when `"preserve"` is active.
- Never bloat the `.vsix` archive with unbundled `node_modules`, test fixtures, or unused native/WASM payloads.

### 7.5 V2+ Modular Roadmap
- **Wave 2 (Data & Python):** JSON / JSONC (`jsonc-parser` preserving comments) and Python (zero-setup via `web-tree-sitter` + `tree-sitter-python.wasm`, honoring multi-line collections/calls without requiring local Python), plus indented `.sass`.
- **Wave 3 (Systems, JVM, .NET & Ruby):** Rust, Java, C#, C++, C, and Ruby implemented via lazy-loaded `web-tree-sitter` WASM language plugins with Allman/K&R brace rules, C/C++ pointer alignment, macro preservation, and attribute/annotation handling.
- **Wave 4 (Migration & Ecosystem Polish):** One-way `--migrate-prettier` config converter, optional import/CSS property sorting, and VS Code Web (`vscode.dev`) browser compatibility.

---

## 8. Selected Architectural Approach & Alternatives Evaluated

Three architectural paths were evaluated against **bundle lightness, customization power, and protection against syntax/formatting regressions**:

| Approach | Summary | Trade-offs | Decision |
| :--- | :--- | :--- | :--- |
| **1. TS/Node Custom Wadler `Doc IR` + Specialized V1 AST Parsers + `LanguagePlugin` Boundary** | `packages/core` owns `Doc IR` (`preserveBreak`), config resolution, Myers diff, and plugin registry. `lang-js` uses `@babel/parser`; `lang-web` uses `parse5` + `postcss` / `postcss-scss`. V2+ languages attach lazily as `web-tree-sitter` WASM plugins. | Lightest V1 `.vsix` (~1.5–2.5 MB bundled); strongest semantic safety for JS/TS ASI, JSX inline whitespace, HTML5, and SCSS nesting; Node single-thread speed is slightly slower than Rust only on 10k+ file CLI batches. | **Selected** |
| **2. Rust Core Compiled to WASM** | Core `Doc IR` and all parsers/printers written in Rust and compiled to WASM for Node/VS Code. | Fastest CLI batch throughput, but doubles toolchain complexity (Rust + WASM + TS), requires writing custom JSX/HTML/SCSS printers and comment attachment from scratch in Rust, and slows iteration. | Rejected |
| **3. 100% `web-tree-sitter` CST from V1** | Every language—including JS/TS/JSX/HTML/SCSS—formatted via Tree-sitter WASM grammars from day one. | Single parser paradigm, but Tree-sitter grammars carry high risk of grotesque edge-case errors on JS ASI semicolons, `<T>` vs JSX ambiguity, and HTML/JSX significant whitespace, plus heavier V1 `.vsix` WASM payloads. | Rejected for V1 (Reserved for V2+ plugins) |

---

## 9. Functional Requirements (V1)

### 9.1 FR-1: Construct-Level Line-Break Control (`lineBreaks`)
Every listed construct supports `"preserve"` (default), `"collapse"`, and `"expand"`:

| Key | Applies To | Default |
| :--- | :--- | :--- |
| `jsxElement` | JSX opening tag, children, and closing tag | `"preserve"` |
| `jsxAttributes` | Multi-line JSX prop lists | `"preserve"` |
| `objectLiteral` | JS/TS object literals and TS object type literals | `"preserve"` |
| `arrayLiteral` | Array literals and tuple types | `"preserve"` |
| `functionParams` | Function, arrow, and method parameter lists | `"preserve"` |
| `callArgs` | Function and constructor call arguments | `"preserve"` |
| `methodChains` | Chained calls (`a().b().c()`) | `"preserve"` |
| `imports` | Named import/export specifier lists | `"preserve"` |
| `ternary` | Conditional expressions (`cond ? a : b`) | `"preserve"` |
| `htmlElements` | Multi-line HTML element children & tag wrapping | `"preserve"` |
| `htmlAttributes` | Multi-line HTML attribute lists | `"preserve"` |
| `cssRules` | CSS/SCSS rule blocks, selector lists, and multi-line values | `"preserve"` |

**Behavioral Semantics:**
- `"preserve"`: Keep multi-line if the source construct already contains an intentional line break; otherwise keep single-line while it fits `printWidth`. Normalize indentation, spacing, quotes, semicolons, and trailing commas in both cases.
- `"collapse"`: Collapse onto a single line whenever it fits `printWidth` (Prettier parity mode).
- `"expand"`: Always format across multiple lines when non-empty.

### 9.2 FR-2: Formatting & Style Options (V1)

| Option | Type / Allowed Values | Default | Scope |
| :--- | :--- | :--- | :--- |
| `tabWidth` | `number` (`1..16`) | `4` | All V1 languages |
| `useTabs` | `boolean` | `false` | All V1 languages |
| `printWidth` | `number` (`40..300`) | `100` | All V1 languages |
| `endOfLine` | `"lf" \| "crlf" \| "auto"` | `"auto"` | All V1 languages |
| `quotes` | `"double" \| "single" \| "preserve"` | `"double"` | JS, TS, HTML, CSS, SCSS |
| `jsxQuotes` | `"double" \| "single" \| "preserve"` | `"double"` | JSX, TSX |
| `semicolons` | `"insert" \| "remove" \| "preserve"` | `"insert"` | JS, JSX, TS, TSX (ASI-safe) |
| `trailingComma` | `"all" \| "es5" \| "none" \| "preserve"` | `"es5"` | JS, JSX, TS, TSX |
| `bracketSpacing` | `boolean` | `true` | JS, JSX, TS, TSX |
| `bracketSameLine` | `boolean` | `false` | JSX, TSX, HTML |
| `singleAttributePerLine` | `boolean` | `false` | JSX, TSX, HTML |
| `arrowParens` | `"always" \| "avoid" \| "preserve"` | `"always"` | JS, JSX, TS, TSX |
| `placeOpenBraceOnNewLine` | `boolean` | `false` | JS, TS, CSS, SCSS |
| `alignObjectProperties` | `"none" \| "colon" \| "value"` | `"none"` | JS, JSX, TS, TSX |
| `returnParentheses` | `"auto" \| "always" \| "omit-single-root"` | `"auto"` | JSX, TSX |
| `htmlWhitespaceSensitivity` | `"css" \| "strict" \| "ignore"` | `"css"` | HTML |
| `maxBlankLines` | `number` (`0..5`) | `1` | All V1 languages |
| `preserveEdgeBlankLines` | `boolean` | `false` | JS, TS, CSS, SCSS (up to 1 blank line immediately after `{` or before `}` inside blocks/classes/CSS rules; file start/end remain trimmed) |
| `trimTrailingWhitespace` | `boolean` | `true` | All V1 languages |
| `insertFinalNewline` | `boolean` | `true` | All V1 languages |

### 9.3 FR-3: Ignore Directives
- **JS / TS:** `// tzone-ignore` (next statement/node/property) and `// tzone-ignore-start` ... `// tzone-ignore-end` (verbatim range preservation).
- **JSX / TSX:** `{/* tzone-ignore */}` (next JSX element or expression container).
- **HTML:** `<!-- tzone-ignore -->` (next HTML node) and `<!-- tzone-ignore-start -->` ... `<!-- tzone-ignore-end -->`.
- **CSS / SCSS:** `/* tzone-ignore */` (next rule/declaration/at-rule) and `/* tzone-ignore-start */` ... `/* tzone-ignore-end */`.

### 9.4 FR-4: Embedded HTML Languages
- `<script>` blocks (including `type="module"` and `lang="ts"`/`type="text/typescript"` where appropriate) are formatted via the JS/TS engine using the resolved config and HTML indentation offset.
- `<style>` blocks (including `lang="scss"`) are formatted via the CSS/SCSS engine.
- Embedded formatting uses a **partial fallback policy**: if an embedded `<script>` or `<style>` block fails to parse (e.g., server-side template syntax), only that invalid embedded block is preserved raw/untouched with a logged warning, while the surrounding valid HTML document continues formatting normally (and the CLI exits with `0` plus a `[WARN]` line on `stderr`).

### 9.5 FR-5: Configuration Resolution & Overrides
1. Nearest `.tzonebeautiful.json` (or `.tzonebeautiful.jsonc`) walking up from the formatted file's directory to the workspace root (or filesystem root in CLI mode if no workspace boundary is given).
   - **Project Wins Exclusively:** When a project `.tzonebeautiful.json` / `.tzonebeautiful.jsonc` exists, it governs 100% of formatting options (ignoring VS Code `theZoneBeautiful.*` formatting settings) to guarantee exact CLI ↔ VS Code parity across team members.
   - **Operational Extension Settings:** Operational VS Code settings (`theZoneBeautiful.enable`, `theZoneBeautiful.debugLogs`, `theZoneBeautiful.configPath`, `theZoneBeautiful.ignorePath`) always remain read from VS Code. When `theZoneBeautiful.configPath` is explicitly set, it takes highest priority over automatic `.tzonebeautiful.json` / `.tzonebeautiful.jsonc` discovery.
2. When no project config file exists: workspace `.vscode/settings.json` under `theZoneBeautiful.*` overrides user global VS Code `theZoneBeautiful.*` settings, falling back to built-in defaults (`tabWidth: 4`, `useTabs: false`). VS Code's `editor.tabSize` / `editor.insertSpaces` are never implicitly inherited.
3. Ignore rules in `.tzonebeautifulignore` are respected consistently by both the CLI and the VS Code extension.
- Support `overrides: [{ files: string[], options: Partial<Config> }]` using standard glob matching.
- Ship a JSON Schema (`schemas/tzonebeautiful.schema.json`) registered in VS Code `contributes.jsonValidation` for `.tzonebeautiful.json` / `.tzonebeautiful.jsonc` autocomplete and validation.

### 9.6 FR-6: VS Code Extension UX
- Marketplace identity: `publisher: "TZoneDRKN"`, `name: "the-zone-beautiful"`, `displayName: "The Zone Beautiful"`.
- Lazy activation via `onLanguage` events strictly for V1 supported language IDs (`javascript`, `javascriptreact`, `typescript`, `typescriptreact`, `html`, `css`, `scss`).
- Skip files matching `.tzonebeautifulignore` consistently with the CLI.
- Register both `DocumentFormattingEditProvider` and `DocumentRangeFormattingEditProvider` (auto-expanding partial selections to the nearest enclosing complete AST statement/rule).
- Commands:
  - `The Zone Beautiful: Format Document`
  - `The Zone Beautiful: Set as Default Formatter` (prompts to apply to Workspace or Global User settings across all 7 V1 languages)
  - `The Zone Beautiful: Create Configuration File` (`.tzonebeautiful.json`)
  - `The Zone Beautiful: Show Output`
- Surface parse/configuration errors in a dedicated `"The Zone Beautiful"` OutputChannel and subtle status bar indicator without blocking modal popups on every save.

### 9.7 FR-7: CLI Specification (`tzone-beautiful` / `tzb`)
- **Arguments & Flags:**
  - `<patterns...>` — file paths or globs (auto-filtered to supported V1 extensions; respecting `.gitignore` and `.tzonebeautifulignore` by default). If a broad glob matches 0 supported files, exit `0` with a warning.
  - `--write` / `-w` — rewrite modified files in place (mutually exclusive with `--check`; combining them exits `2`).
  - `--check` / `-c` — verify formatting without writing; list unformatted files and exit non-zero if any differ.
  - `--stdin` — read source from standard input and write formatted output to standard output (requires `--stdin-filepath` and cannot be combined with file patterns; both violations exit `2`).
  - `--stdin-filepath <path>` — determine parser, config overrides, and `.tzonebeautifulignore` matching when reading from `--stdin`.
  - `--config <path>` — explicit config file path.
  - `--init [--force]` — generate a starter `.tzonebeautiful.json` in the current working directory (refuses to overwrite an existing file unless `--force` is provided).
  - `--version`, `--help`.
- **Default Behavior (No Action Flag):** Passing a single file without `--write` or `--check` prints formatted output to `stdout` non-destructively; passing multiple files without an action flag prints usage guidance (`--write` or `--check`) and exits `2`.
- **Exit Codes:**
  - `0`: All target files formatted or already compliant (including HTML files with embedded `<script>`/`<style>` partial fallback warnings printed as `[WARN]` on `stderr`).
  - `1`: One or more files require formatting (in `--check` mode).
  - `2`: Invalid CLI arguments, invalid configuration, or syntax/internal error.

---

## 10. Non-Functional Requirements & VS Code Marketplace Readiness

### 10.1 Performance
- Single-file formatting latency: `<= 50 ms` p95 for typical source files (`<= 1,000` lines).
- Extension cold activation time: `<= 100 ms`.
- Deterministic output across Windows (`CRLF`/`LF`), macOS, and Linux.

### 10.2 Packaging & Bundle Hygiene
- Bundle the extension entry point with `esbuild` (`--external:vscode --platform=node --format=cjs --minify`).
- Exclude `node_modules/`, source TS files, tests, fixtures, and maps via `.vscodeignore`.
- Package cleanly with `vsce package --no-dependencies`.
- Target V1 `.vsix` size: `<= 3 MB`.

### 10.3 VS Code Marketplace Compliance
- Valid `publisher` field in extension `package.json`, MIT `LICENSE`, polished `README.md`, `CHANGELOG.md`.
- PNG extension icon (`>= 128x128`); no SVG images in Marketplace markdown or icon assets; HTTPS-only external links.
- Verify packaged contents with `vsce ls` prior to release.

### 10.4 Verification & Quality Gates
- **Regression Fixtures:** Comprehensive suite covering all V1 languages (`js`, `jsx`, `ts`, `tsx`, `html`, `css`, `scss`), `"preserve"` vs `"collapse"` vs `"expand"` parity, style combinations, and ignore directives.
- **Idempotency Property Suite:** Automated double-pass assertion (`format(format(x)) === format(x)`) across every fixture and config matrix.
- **Fail-Closed Broken Syntax Suite:** Intentionally malformed inputs across all V1 parsers must abort cleanly with zero edits.
- **Comment & EOL Integrity Suite:** Verify comment counts/locations and `CRLF`/`LF` preservation under `endOfLine: "auto"`.
- **Minimal-Diff `TextEdit` Suite:** Verify edits touch only modified lines in multi-hundred-line files.

---

## 11. V1 Acceptance Criteria & Handoff to Technical SPEC

### 11.1 V1 "Marketplace Ready" Checklist
- [ ] All 7 Core Invariants satisfied and covered by automated tests.
- [ ] All V1 languages (`js`, `jsx`, `ts`, `tsx`, `html`, `css`, `scss`) pass fixture, idempotency, comment, and fail-closed suites.
- [ ] CLI passes `--write`, `--check`, `--stdin`, `--stdin-filepath`, and `--init` integration tests.
- [ ] VS Code extension runs cleanly in Extension Development Host (`Shift+Alt+F`, `Format on Save`, range formatting, config overrides, OutputChannel) and packages via `vsce package --no-dependencies` under 3 MB with zero `prettier` dependencies in `package.json` or lockfile.

### 11.2 Topics to Detail in the Next Artifact (`docs/spec.md`)
1. Monorepo workspace layout (`packages/core`, `packages/lang-js`, `packages/lang-web`, `packages/cli`, `packages/vscode-extension`) and TypeScript build/test tooling.
2. Exact `Doc IR` algebra, Wadler layout algorithm, and `preserveBreak` source-location evaluation rules.
3. `LanguagePlugin` interface contract designed for V1 AST engines and future V2+ `web-tree-sitter` WASM plugins.
4. `@babel/parser` AST-to-Doc rules: comment attachment algorithm, ASI-safe semicolon insertion/removal (`semicolons: "remove"`), `returnParentheses`, JSX whitespace rules, and `alignObjectProperties`.
5. `parse5` HTML5 + `postcss`/`postcss-scss` AST-to-Doc rules: whitespace-sensitive tags (`<pre>`, `<textarea>`, inline elements) and embedded `<script>`/`<style>` delegation.
6. Config discovery, `.tzonebeautiful.json` precedence vs. VS Code settings, `.tzonebeautifulignore` / `.gitignore` resolution, and JSON Schema.
7. Line-granular Myers diff-to-`TextEdit` algorithm and range-formatting strategy in VS Code.

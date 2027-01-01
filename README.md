<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/brand/masters/tzb-lockup-horizontal-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="./assets/brand/masters/tzb-lockup-horizontal-color.svg" />
    <img src="./assets/brand/masters/tzb-lockup-horizontal-color.svg" alt="The Zone Beautiful" width="420" />
  </picture>
</p>

# The Zone Beautiful

[![CI](https://github.com/TZoneDRKN/the-zone-beautiful/actions/workflows/ci.yml/badge.svg)](https://github.com/TZoneDRKN/the-zone-beautiful/actions/workflows/ci.yml)
[![VS Code Marketplace](https://img.shields.io/visual-studio-marketplace/v/TZoneDRKN.the-zone-beautiful?label=VS%20Code%20Marketplace&color=0F0F12)](https://marketplace.visualstudio.com/items?itemName=TZoneDRKN.the-zone-beautiful)
[![Version](https://img.shields.io/badge/version-0.6.0-0F0F12)](./packages/vscode-extension/CHANGELOG.md)
[![Node](https://img.shields.io/badge/node-%3E%3D20.19-0F0F12)](./package.json)
[![License: MIT](https://img.shields.io/badge/license-MIT-C8102E)](./LICENSE)

An independent, Prettier-free multi-language code formatter, CLI (`tzone-beautiful` / `tzb`), and VS Code extension (`TZoneDRKN.the-zone-beautiful`) powered by an iterative Wadler-Lindig Doc IR engine that preserves intentional manual line breaks by default.

## Why The Zone Beautiful?

Opinionated formatters often collapse carefully aligned multi-line expressions or expand short blocks in ways that fight developer intent. **The Zone Beautiful** separates syntactic hygiene from layout decisions — structural constructs default to `"preserve"` while indentation, spacing, quotes, semicolons, and trailing commas are normalized deterministically.

```ts
// Input: messy spacing & mixed quotes, intentional multi-line structure
const   service = {
  endpoint:   'https://api.example.com',
    fallbackMessage: "don't retry",
  headers: {
    Accept: "application/json",
  }
}

// Output: clean indentation & fewest-escapes quoting, manual line breaks preserved
const service = {
    endpoint: "https://api.example.com",
    fallbackMessage: "don't retry",
    headers: {
        Accept: "application/json",
    },
};
```

## Supported Languages & Feature Highlights

| Language | Extensions | Parser Engine | Highlights |
|---|---|---|---|
| JavaScript & JSX | `.js`, `.mjs`, `.cjs`, `.jsx` | `@babel/parser` | ASI-safe `;` removal, legacy decorators fallback, JSX spacing & `jsxQuotes` |
| TypeScript & TSX | `.ts`, `.mts`, `.cts`, `.d.ts`, `.tsx` | `@babel/parser` | Full TS syntax, `returnParentheses`, `quoteProps`, `operatorPosition` |
| HTML | `.html`, `.htm` | `parse5` | Entity safety, omitted optional closing tags written out, other unclosed tags fail closed, `htmlWhitespaceSensitivity`, `<script>`/`<style>` delegation |
| CSS & SCSS | `.css`, `.scss` | `postcss` / `postcss-scss` | Nesting, `$variables`, `@mixin`/`@use`/`@if`, Allman `@else`, `;` termination |
| Indented Sass | `.sass` | Own structural reader | Indentation, spacing after `:`, blank lines and trailing spaces; the compiled CSS stays the same |
| Python | `.py`, `.pyi`, `.pyw` | `tree-sitter` (WASM) | PEP 8 indentation, spacing and blank lines; line breaks, quotes and strings stay as written; no Python installation needed |
| JSON & JSONC | `.json`, `.jsonc` | `jsonc-parser` | Comments and trailing commas in JSONC (`tsconfig.json`, `.vscode/*.json`), no trailing commas added to `.json` files, strict `.json` stays fail-closed, line-break preservation |

- **12 Per-Construct Line Break Modes (`lineBreaks.*`):** Independently set `"preserve"`, `"collapse"`, or `"expand"` for objects, arrays, imports, exports, parameters, arguments, chains, ternaries, JSX attributes/children, HTML attributes, and CSS rules.
- **Smart & Context-Aware Quoting:** Separate `quotes` (JS/TS/CSS/SCSS), `jsxQuotes` (JSX attributes), and `htmlQuotes` (HTML attributes) with fewest-escapes preservation and `"auto"` detection (`autoQuoteMode`: `"file"` | `"project-majority"` | `"project-follow"`).
- **Rich Syntactic Options:** `tabWidth` (`1..16`), `useTabs`, `printWidth`, `maxBlankLines`, `quoteProps`, `operatorPosition`, `semicolons`, `trailingComma`, `arrowParens`, `alignObjectProperties`, `placeOpenBraceOnNewLine`, and `returnParentheses`, all customizable per glob via `overrides`.
- **Opt-in Import Sorting:** `sortImports` orders JS/TS imports, packages before project files, without moving side-effect imports such as `import "./styles.css"`. With `sortImportsPastStyles`, packages are sorted past style imports while your own files stay on their side of them.

## Architecture & Engineering Highlights

The repository is structured as a strict TypeScript monorepo with a parser-free core boundary:

| Package | Responsibility |
|---|---|
| [`packages/core`](./packages/core) | Parser-free Wadler-Lindig Doc IR & iterative printer, `preserveBreak`/`preserveGroup`, config/override loader, `.tzonebeautifulignore` resolver, fail-closed pipeline, smart-quote scanner, and Myers `LineEdit` engine |
| [`packages/lang-js`](./packages/lang-js) | JS, JSX, TS, and TSX AST engine (`@babel/parser`), single-owner token-aware comment attachment, `tzone-ignore` directives, and range snapping |
| [`packages/lang-web`](./packages/lang-web) | HTML (`parse5` with delegated `<script>`/`<style>` formatting) and CSS/SCSS (`postcss` / `postcss-scss`) and indented Sass printers |
| [`packages/lang-json`](./packages/lang-json) | JSON and JSONC printer (`jsonc-parser`) with comment preservation |
| [`packages/lang-python`](./packages/lang-python) | Python whitespace formatter on `web-tree-sitter`, with a check that the program's tokens and nesting are unchanged |
| [`packages/cli`](./packages/cli) | Cross-platform bundled CLI (`tzone-beautiful` / `tzb`) supporting `--write`, `--check`, `--stdin --stdin-filepath`, `--init` (optionally `--from-prettier`), `--cache`, and `project-majority` workspace scanning |
| [`packages/vscode-extension`](./packages/vscode-extension) | VS Code extension (`DocumentFormattingEditProvider` and `DocumentRangeFormattingEditProvider`) with `project-follow` quote tracking and diagnostics UI |

### Core Guarantees

- **Zero Prettier & Zero External Runtime Dependencies:** Runs purely in Node.js with zero reliance on `prettier` or external system binaries.
- **Iterative Doc IR Engine:** Stack-safe rendering prevents call-stack overflows on deeply nested ASTs.
- **Strict Idempotency & Fail-Closed Guard:** Every format run verifies `format(format(code)) === format(code)` and aborts with zero edits if re-parsing fails or any comment is lost (`printedCommentCount === parsed.commentCount`).
- **Minimal-Diff Editor Edits:** Myers line diff (`computeLineEdits`) preserves cursors, code folds, breakpoints, and blame history.
- **Verified Performance Targets:** Benchmarked at `<= 50 ms` p95 on 1,000-line files across TSX, TS, HTML, SCSS, JSONC, and Python, and `<= 100 ms` extension cold load.

## Encoding

The command line reads UTF-8 only. A file in another encoding is left byte for byte and reported with exit code 2; list it in `.tzonebeautifulignore` to skip it.

## Python

Python files use `tabWidth`, `useTabs`, `endOfLine`, `maxBlankLines`, `preserveEdgeBlankLines`, `trimTrailingWhitespace`, `insertFinalNewline`, `overrides`, `.editorconfig` and ignore files. `quotes`, `semicolons`, `trailingComma`, `printWidth`, `bracketSpacing`, `lineBreaks` and `alignObjectProperties` do not apply. Functions and classes get the blank lines PEP 8 asks for, even though `maxBlankLines` defaults to 1. `# tzone-ignore` keeps the next statement as written. Comparing programs in the test suite needs a local Python; `node scripts/check-python-corpus.mjs` runs the same comparison over its standard library.

## Quick Start & Local Development

Requires **Node.js `>= 20.19.0`**. Build bundles before running the full test suite so CLI process-spawn integration tests run against the compiled binary:

```bash
npm ci
npm run typecheck
npx tsc -p packages/vscode-extension/tsconfig.json
npm run build
npm test
npm run audit:release
npm run bench
```

### Running the CLI Locally

After `npm run build`, invoke the bundled CLI directly with Node.js (or link it globally via `npm link --workspace=packages/cli`):

```bash
node packages/cli/dist/cli.js --init
node packages/cli/dist/cli.js --check .   # includes dot files; honors .gitignore and .tzonebeautifulignore
node packages/cli/dist/cli.js --write src/
node packages/cli/dist/cli.js --check --cache .   # skip files unchanged since the last clean run
node packages/cli/dist/cli.js --init --from-prettier   # migrate a JSON/JSONC Prettier config
```

### Installing the VS Code Extension

Install directly from the **[Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=TZoneDRKN.the-zone-beautiful)** or via the VS Code CLI:

```bash
code --install-extension TZoneDRKN.the-zone-beautiful
```

To install a locally built `.vsix` after `npm run build` and `npm run audit:release`:

```bash
code --install-extension packages/vscode-extension/the-zone-beautiful-0.6.0.vsix --force
```

## Configuration Example

The VS Code extension explains each option and value on hover and completion, in English or Portuguese (Brazil) following the display language. A `$schema` line takes precedence over that; for Portuguese, point it to `tzonebeautiful.schema.pt-br.json`.

Create `.tzonebeautiful.json` or `.tzonebeautiful.jsonc` at your repository root (or run `tzone-beautiful --init`). When no such file exists, `.editorconfig` (`indent_style`, `indent_size`, `tab_width`, `end_of_line`, `max_line_length`, `trim_trailing_whitespace`, `insert_final_newline`) is used as the base instead:

```json
{
  "$schema": "./schemas/tzonebeautiful.schema.json",
  "tabWidth": 4,
  "useTabs": false,
  "quotes": "auto",
  "jsxQuotes": "auto",
  "htmlQuotes": "double",
  "autoQuoteMode": "project-follow",
  "semicolons": "insert",
  "trailingComma": "none",
  "lineBreaks": {
    "objectLiteral": "preserve",
    "arrayLiteral": "preserve",
    "jsxAttributes": "preserve",
    "methodChains": "preserve"
  },
  "overrides": [
    {
      "files": ["*.css", "*.scss"],
      "options": { "tabWidth": 2 }
    }
  ]
}
```

## Documentation & Resources

- **Technical Specification:** [docs/spec.md](./docs/spec.md)
- **Product Requirements:** [docs/prd.md](./docs/prd.md)
- **V2+ Language Roadmap:** [docs/roadmap.md](./docs/roadmap.md)
- **Config JSON Schema:** [schemas/tzonebeautiful.schema.json](./schemas/tzonebeautiful.schema.json)
- **Release Changelog:** [packages/vscode-extension/CHANGELOG.md](./packages/vscode-extension/CHANGELOG.md)
- **Brand & Logo Guidelines:** [assets/brand/BRAND_GUIDELINES.md](./assets/brand/BRAND_GUIDELINES.md)
- **License:** [MIT](./LICENSE)

Repository: [https://github.com/TZoneDRKN/the-zone-beautiful](https://github.com/TZoneDRKN/the-zone-beautiful)

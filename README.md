<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/brand/masters/tzb-lockup-horizontal-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="./assets/brand/masters/tzb-lockup-horizontal-color.svg" />
    <img src="./assets/brand/masters/tzb-lockup-horizontal-color.svg" alt="The Zone Beautiful" width="420" />
  </picture>
</p>

# The Zone Beautiful

An independent, customizable multi-language code formatter, CLI (`tzone-beautiful` / `tzb`), and VS Code extension (`TZoneDRKN.the-zone-beautiful`) built with an iterative Wadler-Lindig Doc IR engine and zero Prettier runtime dependency.

## Packages

- [`packages/core`](./packages/core) — Doc IR builder & iterative printer, `preserveBreak`/`preserveGroup`, config/override loader, `.tzonebeautifulignore` resolver, fail-closed pipeline, and minimal `LineEdit` engine.
- [`packages/lang-js`](./packages/lang-js) — JavaScript, JSX, TypeScript, and TSX parser (`@babel/parser`), single-owner comment attachment, and AST printer.
- [`packages/lang-web`](./packages/lang-web) — HTML (`parse5` with embedded `<script>`/`<style>` delegation) and CSS/SCSS (`postcss` / `postcss-scss`) printers.
- [`packages/cli`](./packages/cli) — Cross-platform `tzone-beautiful` / `tzb` CLI supporting `--write`, `--check`, `--stdin --stdin-filepath`, and `--init`.
- [`packages/vscode-extension`](./packages/vscode-extension) — VS Code formatting extension (`DocumentFormattingEditProvider` and `DocumentRangeFormattingEditProvider`).

## Quick Start

```bash
npm install
npm run typecheck
npm test
npm run build
```

## Customization Highlights

Configure per-project rules in `.tzonebeautiful.json` / `.tzonebeautiful.jsonc` (or VS Code `theZoneBeautiful.*` settings):
- **Spacing & Layout:** `tabWidth` (`1..16`, e.g. `2` or `4`), `useTabs`, `printWidth`, `maxBlankLines`, and 12 per-construct `lineBreaks.*` modes (`"preserve"` | `"collapse"` | `"expand"`), plus per-language/glob `overrides`.
- **Smart & Context-Aware Quoting:** Separate `quotes` (JS/TS/CSS/SCSS), `jsxQuotes` (JSX attributes), and `htmlQuotes` (HTML attributes) with fewest-escapes preservation and `"auto"` detection (`autoQuoteMode`: `"file"` | `"project-majority"` | `"project-follow"`).
- **Syntax Styling:** `quoteProps`, `operatorPosition`, `semicolons`, `trailingComma`, `arrowParens`, `alignObjectProperties`, `placeOpenBraceOnNewLine`, and `returnParentheses`.

See [docs/spec.md](./docs/spec.md) for the technical specification and [docs/roadmap.md](./docs/roadmap.md) for upcoming V2+ language support.

Repository: [https://github.com/TZoneDRKN/the-zone-beautiful](https://github.com/TZoneDRKN/the-zone-beautiful)

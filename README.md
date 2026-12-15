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

Repository: [https://github.com/TZoneDRKN/the-zone-beautiful](https://github.com/TZoneDRKN/the-zone-beautiful)

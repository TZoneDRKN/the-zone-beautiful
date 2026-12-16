# Changelog

## 0.2.1

- **Marketplace README Header Image Fix:** Resolved broken relative icon image path in the packaged extension README by using the canonical monorepo HTTPS asset URL and configuring `vsce` monorepo base URLs.
- **Third-Party License Compliance:** Added automatically generated `THIRD_PARTY_NOTICES.txt` inside the `.vsix` covering all bundled open-source runtime dependencies.

## 0.2.0

- **Smart Fewest-Escapes Quotes:** Preserves alternate delimiters when converting quotes to avoid noisy escapes (`'" "'`, `"don't"`, mixed-quote JSX attributes verbatim, and cleaner HTML entities).
- **Separated HTML Attribute Quoting (`htmlQuotes`):** Decouples `htmlQuotes` (`"double" | "single" | "preserve" | "auto"`, default `"double"`) from JS/CSS `quotes` (`quotes`, `jsxQuotes`, `htmlQuotes`), plus coordinated multi-block `<script>`/`<style>` `"auto"` detection inside HTML documents.
- **Adaptive `"auto"` Quote Mode (`autoQuoteMode`):** Supports `"file"` (anchor per category per file), `"project-majority"` (bounded workspace scan respecting ignores and `.tzonebeautiful.json` overrides), and `"project-follow"` (tracks open-editor anchor changes in VS Code `workspaceState`, with new `The Zone Beautiful: Reset Learned Quote Preferences` command).
- **New Syntactic Options:** Added `quoteProps` (`"preserve" | "as-needed" | "consistent"`) integrated with `alignObjectProperties`, and `operatorPosition` (`"end" | "start"`) with per-operator manual line-break preservation.

## 0.1.0

- Initial release supporting JavaScript, JSX, TypeScript, TSX, HTML (including embedded `<script>` and `<style>` blocks), CSS, and SCSS.
- Granular per-construct `lineBreaks` modes (`preserve`, `collapse`, `expand`), `returnParentheses`, `alignObjectProperties`, `placeOpenBraceOnNewLine`, and `htmlWhitespaceSensitivity`.
- Shared `.tzonebeautiful.json` / `.tzonebeautiful.jsonc` discovery with overrides, `.tzonebeautifulignore` filtering, range formatting with AST snapping, and fail-closed syntax/comment guards.

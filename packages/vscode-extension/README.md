<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/TZoneDRKN/the-zone-beautiful/main/assets/brand/variants/tzb-lockup-horizontal-dark-1200.png" />
    <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/TZoneDRKN/the-zone-beautiful/main/assets/brand/variants/tzb-lockup-horizontal-color-1200.png" />
    <img src="https://raw.githubusercontent.com/TZoneDRKN/the-zone-beautiful/main/assets/brand/variants/tzb-lockup-horizontal-color-1200.png" alt="The Zone Beautiful" width="420" />
  </picture>
</p>

# The Zone Beautiful

An independent, Prettier-free multi-language code formatter for VS Code that cleans indentation, spacing, quotes, semicolons, and trailing commas while **preserving intentional manual line breaks by default**.

## Why The Zone Beautiful?

Most opinionated formatters collapse or re-wrap carefully structured code whenever a line crosses or falls under `printWidth`. **The Zone Beautiful** defaults structural constructs to `"preserve"` — keeping your manual multi-line layout intact while enforcing clean, deterministic syntax rules.

```ts
// Before (messy indentation & mixed quotes, intentional multi-line layout)
const   config = {
    endpoint:   'https://api.example.com',
      greeting: "don't break",
   headers: {
     Accept: "application/json",
   }
}

// After (cleaned & aligned, manual line breaks & fewest-escapes quotes preserved)
const config = {
    endpoint: "https://api.example.com",
    greeting: "don't break",
    headers: {
        Accept: "application/json",
    },
};
```

## Supported Languages

| Language | Extensions | Parser Engine |
|---|---|---|
| JavaScript & JSX | `.js`, `.mjs`, `.cjs`, `.jsx` | `@babel/parser` |
| TypeScript & TSX | `.ts`, `.mts`, `.cts`, `.d.ts`, `.tsx` | `@babel/parser` |
| HTML (with embedded `<script>` & `<style>`) | `.html`, `.htm` | `parse5` + delegated JS/CSS |
| CSS & SCSS | `.css`, `.scss` | `postcss` & `postcss-scss` |
| Indented Sass | `.sass` | Own structural reader |
| Python | `.py`, `.pyi`, `.pyw` | `tree-sitter` (WASM), no Python installation needed |
| JSON & JSONC | `.json`, `.jsonc` | `jsonc-parser` |

## Key Capabilities

- **Intentional Line-Break Freedom (`preserve` | `collapse` | `expand`)**: Configure 12 per-construct `lineBreaks.*` rules (objects, arrays, imports, exports, parameters, arguments, chains, JSX, HTML, CSS, and more) independently.
- **Smart & Adaptive Quoting**: Separate `quotes` (JS/TS/CSS/SCSS), `jsxQuotes` (JSX attributes), and `htmlQuotes` (HTML attributes) with fewest-escapes preservation and adaptive `"auto"` modes (`"file"`, `"project-majority"`, `"project-follow"`).
- **Rich Syntactic Formatting**: Full control over `tabWidth` (`1..16`), `useTabs`, `quoteProps` (`"preserve"` | `"as-needed"` | `"consistent"`), `operatorPosition` (`"end"` | `"start"`), `alignObjectProperties`, `placeOpenBraceOnNewLine` (Allman), `returnParentheses`, `semicolons`, `trailingComma`, and `arrowParens`.
- **Opt-in Import Sorting** (`sortImports`): orders JavaScript and TypeScript imports, packages first and then project files. Side-effect imports such as `import "./styles.css"` never move, and nothing is sorted across them. With `sortImportsPastStyles`, packages can be sorted past style imports, while your own files never cross them.
- **Minimal Diff Edits**: Computes line-granular edits (`computeLineEdits`) so editor cursors, folds, breakpoints, and undo history stay intact.
- **Format Selection**: Formats complete statements, expressions, embedded HTML blocks, and JSON objects and arrays while preserving the contents of multiline template literals.
- **Fail-Closed Safety**: Never rewrites files on syntax errors or mismatched comment counts — aborts cleanly with zero edits and reports diagnostics in Output. Closing tags that HTML5 lets you omit (such as `<p>`, `<li>`, or `<td>`) are accepted and written out; every other unclosed element is left untouched and reported.
- **Shared Config & Ignore Parity**: Reads `.tzonebeautiful.json` / `.tzonebeautiful.jsonc` (with glob `overrides`) and `.tzonebeautifulignore` identically to the companion `tzone-beautiful` (`tzb`) CLI available in the source repository. When no `.tzonebeautiful.json` is found, `.editorconfig` (`indent_style`, `indent_size`, `tab_width`, `end_of_line`, `max_line_length`, `trim_trailing_whitespace`, `insert_final_newline`) is used as the base, and your VS Code settings still take priority.

- **Configuration Help in English and Portuguese (Brazil)**: Hover or complete any option in `.tzonebeautiful.json` / `.tzonebeautiful.jsonc`, or open Settings, to see what it does and what each value means, in your VS Code display language. A `$schema` line in the file takes precedence over this: remove it, or point it to `tzonebeautiful.schema.pt-br.json` for Portuguese.

## Python

Python is formatted following PEP 8: indentation, spacing and blank lines. Line breaks, quotes, commas and the inside of strings stay as written. `quotes`, `semicolons`, `trailingComma`, `printWidth`, `bracketSpacing`, `lineBreaks` and `alignObjectProperties` do not apply, and Format Selection is not available yet.

## Quick Start

1. Open the Command Palette (`Ctrl+Shift+P` / `Cmd+Shift+P`) and run **`The Zone Beautiful: Set as Default Formatter`**.
2. Optionally enable Format on Save in VS Code `settings.json`:
   ```json
   {
     "editor.formatOnSave": true
   }
   ```
3. Run **`The Zone Beautiful: Create Configuration File`** (or create `.tzonebeautiful.json` at your project root):
   ```json
   {
     "tabWidth": 4,
     "quotes": "auto",
     "autoQuoteMode": "project-follow",
     "htmlQuotes": "double"
   }
   ```

## Commands

- `The Zone Beautiful: Format Document` (`theZoneBeautiful.formatDocument`)
- `The Zone Beautiful: Set as Default Formatter` (`theZoneBeautiful.setDefaultFormatter`)
- `The Zone Beautiful: Create Configuration File` (`theZoneBeautiful.createConfigFile`)
- `The Zone Beautiful: Show Output` (`theZoneBeautiful.showOutput`)
- `The Zone Beautiful: Reset Learned Quote Preferences` (`theZoneBeautiful.resetQuotePreferences`)

## Links & Feedback

- **Release Notes:** [Changelog](https://github.com/TZoneDRKN/the-zone-beautiful/blob/main/packages/vscode-extension/CHANGELOG.md)
- **GitHub Repository:** [https://github.com/TZoneDRKN/the-zone-beautiful](https://github.com/TZoneDRKN/the-zone-beautiful)
- **Technical Specification:** [https://github.com/TZoneDRKN/the-zone-beautiful/blob/main/docs/spec.md](https://github.com/TZoneDRKN/the-zone-beautiful/blob/main/docs/spec.md)
- **Configuration JSON Schema:** [https://github.com/TZoneDRKN/the-zone-beautiful/blob/main/schemas/tzonebeautiful.schema.json](https://github.com/TZoneDRKN/the-zone-beautiful/blob/main/schemas/tzonebeautiful.schema.json)
- **Report Issues & Feature Requests:** [https://github.com/TZoneDRKN/the-zone-beautiful/issues](https://github.com/TZoneDRKN/the-zone-beautiful/issues)

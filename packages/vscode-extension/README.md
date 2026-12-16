<p align="center">
  <img src="assets/icon.png" alt="The Zone Beautiful" width="96" height="96" />
</p>

# The Zone Beautiful

An independent, Prettier-free multi-language code formatter for VS Code that respects intentional manual line breaks by default.

## Supported Languages (V1)

- JavaScript (`.js`, `.mjs`, `.cjs`) & JSX (`.jsx`)
- TypeScript (`.ts`, `.mts`, `.cts`, `.d.ts`) & TSX (`.tsx`)
- HTML (`.html`, `.htm`) with embedded `<script>` and `<style>` blocks
- CSS (`.css`) & SCSS (`.scss`)

## Key Capabilities

- **Line Break Freedom (`preserve` | `collapse` | `expand`)**: Keep intentional multi-line JSX, objects, arrays, chains, HTML elements, and CSS selectors instead of aggressively flattening or expanding them.
- **Configurable Spacing & Quotes**: Customize `tabWidth` (e.g., `2` or `4`), `useTabs`, `quotes`, `jsxQuotes`, `htmlQuotes`, fewest-escapes handling, and adaptive `"auto"` modes (`file`, `project-majority`, `project-follow`) alongside `quoteProps` and `operatorPosition`.
- **Exact CLI & Editor Parity**: Reads `.tzonebeautiful.json` / `.tzonebeautiful.jsonc` (with glob `overrides`) and `.tzonebeautifulignore` identically to the `tzone-beautiful` (`tzb`) CLI.
- **Minimal Diff Edits**: Computes surgical line edits (`computeLineEdits`) so cursors, folds, and git blame stay intact.
- **Fail-Closed Safety**: Never rewrites source files on syntax errors or mismatched comment counts.

## Commands

- `The Zone Beautiful: Format Document`
- `The Zone Beautiful: Set as Default Formatter`
- `The Zone Beautiful: Create Configuration File`
- `The Zone Beautiful: Show Output`
- `The Zone Beautiful: Reset Learned Quote Preferences`

Source repository: [https://github.com/TZoneDRKN/the-zone-beautiful](https://github.com/TZoneDRKN/the-zone-beautiful)

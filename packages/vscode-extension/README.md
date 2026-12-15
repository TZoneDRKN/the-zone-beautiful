# The Zone Beautiful

An independent, Prettier-free multi-language code formatter for VS Code that respects intentional manual line breaks by default.

## Supported Languages (V1)

- JavaScript (`.js`, `.mjs`, `.cjs`) & JSX (`.jsx`)
- TypeScript (`.ts`, `.mts`, `.cts`, `.d.ts`) & TSX (`.tsx`)
- HTML (`.html`, `.htm`) with embedded `<script>` and `<style>` blocks
- CSS (`.css`) & SCSS (`.scss`)

## Key Capabilities

- **Line Break Freedom (`preserve` | `collapse` | `expand`)**: Keep intentional multi-line JSX, objects, arrays, chains, HTML elements, and CSS selectors instead of aggressively flattening or expanding them.
- **Exact CLI & Editor Parity**: Reads `.tzonebeautiful.json` / `.tzonebeautiful.jsonc` and `.tzonebeautifulignore` identically to the `tzone-beautiful` (`tzb`) CLI.
- **Minimal Diff Edits**: Computes surgical line edits (`computeLineEdits`) so cursors, folds, and git blame stay intact.
- **Fail-Closed Safety**: Never rewrites source files on syntax errors or mismatched comment counts.

## Commands

- `The Zone Beautiful: Format Document`
- `The Zone Beautiful: Set as Default Formatter`
- `The Zone Beautiful: Create Configuration File`
- `The Zone Beautiful: Show Output`

Source repository: [https://github.com/TZoneDRKN/the-zone-beautiful](https://github.com/TZoneDRKN/the-zone-beautiful)

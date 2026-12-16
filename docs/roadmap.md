# Roadmap: `the-zone-beautiful`

This document tracks planned features and multi-language expansion waves beyond the current `0.2.0` release. All releases follow synchronized SemVer (`MAJOR.MINOR.PATCH` / `x.x.x`) across the monorepo packages, CLI, and VS Code extension.

## Near-Term Formatting Enhancements (`0.3.0`)

- **Opt-In Import Sorting (`sortImports`):** Group and sort JS/TS `import` declarations cleanly (external packages followed by relative imports, with configurable side-effect preservation for `import "./styles.css"`, attached comments, and `tzone-ignore` directives).
- **Enhanced Style Controls:** Evaluate additional community-requested layout refinements that uphold strict idempotency and intentional line-break preservation.

## Multi-Language Expansion (V2+ Waves)

Each additional language plugin will integrate directly against `@the-zone-beautiful/core`'s `LanguagePlugin` contract without requiring external compiler or runtime binaries on end-user machines:

### Wave 1 — Configuration & Preprocessor Formats
- **JSON & JSONC (`@the-zone-beautiful/lang-json`):** Comment-preserving formatting via `jsonc-parser` (supporting `tsconfig.json`, `.vscode/settings.json`, multi-line arrays/objects under `"preserve" | "collapse" | "expand"`).
- **Indented Sass (`.sass`):** Indentation-sensitive Sass syntax alongside existing `.css` and `.scss`.

### Wave 2 — Zero-Runtime Polyglot Plugins (`web-tree-sitter` WASM / Pure JS)
- **Python (`.py`, `.pyi`):** CST/token-safe formatter bundled with `web-tree-sitter` WASM (zero local `python` installation required) honoring `"preserve"` on collections (`pythonCollections`), function calls (`pythonCalls`), and PEP 8 blank lines.
- **Systems, JVM, .NET & Scripting (`@the-zone-beautiful/lang-cst` via `web-tree-sitter` WASM):**
  - **C & C++:** Preprocessor macro safety (`preserveMacros`), configurable pointer alignment (`cppPointerAlignment`: `"left" | "right" | "middle" | "preserve"`), K&R vs. Allman braces.
  - **C# & Java:** Independent Allman/K&R defaults, annotation/attribute placement (`annotationsAndAttributes`), LINQ/Stream chain preservation, struct/class field breaks (`structAndClassFields`).
  - **Rust:** `#[attribute]` and `match` arm formatting (`matchAndSwitchArms`), macro invocation and raw string (`r#"..."#`) safety.
  - **Ruby:** `do ... end` vs `{ ... }` block modes (`rubyBlocks`), heredocs (`<<~EOF`), string interpolation (`#{...}`).

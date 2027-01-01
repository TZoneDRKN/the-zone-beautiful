# Roadmap: `the-zone-beautiful`

This document tracks planned features and multi-language expansion waves beyond the current `0.6.0` release. All releases follow synchronized SemVer (`MAJOR.MINOR.PATCH` / `x.x.x`) across the monorepo packages, CLI, and VS Code extension.

## Near-Term Formatting Enhancements

- **Enhanced Style Controls:** Evaluate additional community-requested layout refinements that uphold strict idempotency and intentional line-break preservation.

## Multi-Language Expansion (V2+ Waves)

Each additional language plugin will integrate directly against `@the-zone-beautiful/core`'s `LanguagePlugin` contract without requiring external compiler or runtime binaries on end-user machines:

### Wave 2 — Zero-Runtime Polyglot Plugins (`web-tree-sitter` WASM / Pure JS)
- **Python (`.py`, `.pyi`, `.pyw`):** shipped in 0.6.0 for indentation, spacing and PEP 8 blank lines ([design](./designs/0.6.0-python.md)). Next, in order:
  1. `preserve`, `collapse` and `expand` for collections, calls and parameters, with trailing commas.
  2. Quotes, docstring indentation, import sorting, Format Selection, `# fmt: off`.
  3. Wrapping long lines by `printWidth`.
- **Systems, JVM, .NET & Scripting (`@the-zone-beautiful/lang-cst` via `web-tree-sitter` WASM):**
  - **C & C++:** Preprocessor macro safety (`preserveMacros`), configurable pointer alignment (`cppPointerAlignment`: `"left" | "right" | "middle" | "preserve"`), K&R vs. Allman braces.
  - **C# & Java:** Independent Allman/K&R defaults, annotation/attribute placement (`annotationsAndAttributes`), LINQ/Stream chain preservation, struct/class field breaks (`structAndClassFields`).
  - **Rust:** `#[attribute]` and `match` arm formatting (`matchAndSwitchArms`), macro invocation and raw string (`r#"..."#`) safety.
  - **Ruby:** `do ... end` vs `{ ... }` block modes (`rubyBlocks`), heredocs (`<<~EOF`), string interpolation (`#{...}`).

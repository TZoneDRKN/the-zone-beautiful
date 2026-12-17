# Formatter Regression Repairs

Restore comment placement, syntax, and value preservation in document and selection formatting. Keep the existing configuration schema, layout defaults, package boundaries, and verification guards.

## Approaches

Use focused repairs at the relevant printing, parsing, or scanning decision. A central post-format rewrite would lack the syntax and layout context needed to preserve comments and literals. A formatter rewrite would change unrelated output.

## Design

- JavaScript and TypeScript printers emit each tracked comment once, keep tokens out of line comments, and preserve grouping, decorators, and ASI boundaries. Object alignment follows the document group's actual layout.
- Selection formatting lets the document printer apply indentation, leaves raw literal lines intact, and initializes the plugin before parsing.
- CSS and HTML preserve signed values, selector boundaries, raw text, and inline spacing. Quote scanning agrees with parser-backed categories for the reported cases.
- The configuration loader reports file read failures through its validation error. The README and technical specification describe the accepted options and current implementation.

Regressions exercise the normal entry points, check semantic details that re-parsing alone cannot prove, and verify stable formatting on a second pass.

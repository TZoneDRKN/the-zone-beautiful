# Formatter Regression Repairs Implementation Plan

**Goal** — Fix the reported high, medium, and low priority formatter defects.

**Architecture** — Keep fixes with the code that owns each layout or lexical decision. Use the existing formatter entry points and regression suites for verification.

**Tech stack** — TypeScript, Babel, PostCSS, parse5, Node.js, VS Code, and Vitest.

**Design** — [Formatter Regression Repairs](../designs/2026-12-17-formatter-regressions.md)

## Verification focus

- Same-line and own-line comments before punctuation must survive and leave the punctuation active.
- Templates in nested selections and embedded scripts must keep their raw content.
- Conditional types and classic for initializers must retain their parsed structure.
- Quoted URL contents and nested parentheses must leave following CSS strings visible to the scanner.
- HTML collapse must preserve the spacing between inline children.

## Work

1. Validate the README example using the existing config validator. Correct the semicolon mode, line break keys, tokenizer documentation, and command count.
2. Exercise arrays, substitutions, chains, JSX, parameters, and import/export comments in the JS tests. Update comment rendering in `context.ts`, `chains.ts`, `jsx.ts`, `expressions.ts`, and `statements.ts`. Use the existing comment attachment and document builders.
3. Exercise conditional type precedence, nested `in`, decorated default exports, class ASI, abstract and overload methods, and object alignment. Update `parens.ts`, `typescript.ts`, `statements.ts`, and `collections.ts`. Compare the second format pass to the first.
4. Exercise function selections, nested and embedded multiline templates, and a width-sensitive expression in the range provider tests. Update `packages/lang-js/src/range.ts` and `packages/vscode-extension/src/providers/rangeFormatter.ts`. Use `baseIndentLevel` and preserve the full document reparse.
5. Exercise CSS signed values, SCSS selector and URL comments, HTML raw text and collapse in the web tests. Update the CSS tokenizer, parser, and printer and the HTML parser and printer.
6. Exercise quote categories, a directory config path, and an initial empty verbatim line in the core tests. Update `quotes/scanner.ts`, `config/loader.ts`, and `doc/printer.ts`.
7. Run the targeted suites, type-check the project and extension, build, and run the complete unit suite. Review the diff for unrelated changes.

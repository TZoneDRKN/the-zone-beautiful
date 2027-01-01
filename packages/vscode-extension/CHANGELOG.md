# Changelog

## 0.6.0

- **Python (`.py`, `.pyi`, `.pyw`)**: formats indentation, spacing and blank lines following PEP 8, without needing Python installed. Line breaks, quotes, commas and the inside of strings stay as written, and a file that cannot be read with certainty is left as it is. Format Selection is not available for Python.
- **Command line**: `.venv` and `site-packages` folders are skipped.
- **Command line**: a file that is not valid UTF-8, in any language, is now left untouched and reported with exit code 2. Before, it could be rewritten with damaged characters. List such files in `.tzonebeautifulignore` to skip them.

## 0.5.0

- **Indented Sass (`.sass`)**: formats indentation, the space after `:`, blank lines and trailing spaces without changing the compiled CSS. A colon with no space after it is left as written, because Sass reads `display:none` as a selector. Format Selection is not available for `.sass`.
- **CSS and SCSS** with `preserveEdgeBlankLines` on and `insertFinalNewline` off no longer change on the second format.

## 0.4.0

- **`sortImportsPastStyles`** (off by default): with `sortImports`, packages are sorted past style imports such as `import "./x.css"`. Your own files never cross them, and styles keep their order.

## 0.3.2

- **HTML tags are never silently deleted**: a tag the parser ignores where it stands (a repeated `<body>`, a `<caption>` inside a `<div>`) now makes the file be left as it is, with a message naming the tag.
- **Icons in buttons and labels** (and other blocks inside inline elements) get their final layout on the first save instead of changing again on the second, including with `htmlElements: "expand"` and around stray table tags.
- **HTML with `<pre>`, `<textarea>` or multi-line comments** gets its final layout on the first save when a later line is too long.
- **Multi-line HTML comments** keep their blank lines and trailing spaces.
- **`semicolons: "remove"`** keeps the `;` after a bare `global` that is followed by a block.

## 0.3.1

- **`semicolons: "remove"` no longer changes what a class means** when a field is named `get`, `set` or `static` (optional or not): its `;` is kept. The same applies to interfaces and object types, including a property followed by a call signature such as `(): void`, which used to become a method. Fields named `in` or `instanceof` are no longer refused.
- **Class members and empty `case`s:** a `;` opening a line no longer moves or drops the blank line before a comment on the next format, and a comment after `case 1:` stays on its line.
- **Format Selection in tab-indented files** now counts each tab as `tabWidth` columns when wrapping.
- **Portuguese**: the extension's notifications, pickers and status bar hint now follow the VS Code display language (`pt-br`). Formatter error details stay in English.
- **HTML pages with text at the end of `<body>`** (such as `<body>Hello</body>`) are formatted instead of being refused, including ones with an omitted `</p>` or `</li>` before `</body>` or `</html>`.
- **HTML is stable on a second save** in cases where it changed again: a tag that wraps its attributes inside a paragraph, double spaces in text, inline elements around blocks with `htmlElements: "expand"`, and broken elements in `ignore` whitespace mode. Multiple spaces within a line of text are now kept.
- **HTML parser** (`parse5`) updated to version 8, which fixes a published denial-of-service flaw. Formatting output is unchanged.
- **Stray `;`** no longer takes the comment written before it, so a `tzone-ignore` there is honored, and it leaves no blank line in an otherwise empty `case`.
- **Comments before a `;`**, as in `debugger /* c */;`, no longer make the file be rejected.
- **Second format** no longer changes the result when a comment sits between a tag and its template, or between a number and a `[` on the next line. A number read with `[ ]` is no longer wrapped in parentheses.

## 0.3.0

- **Import sorting** (opt-in): `"sortImports": true` orders JavaScript and TypeScript imports, packages first and then project files, including the names inside `{ }`. Side-effect imports such as `import "./styles.css"` never move, comments travel with their import, and Format Selection never reorders code.
- **Blank lines after comments** are no longer removed in JavaScript and TypeScript, so a file header stays separated from the code below it.
- **Lines that start with `;`** (as in `;[1].map(f)`) no longer make a second format change the result, or make a file with comments around them be rejected.
- **Object types written on one line** that do not fit now break between their members in a single pass, instead of breaking inside one of them.

## 0.2.12

- **Format Selection** now aligns the formatted block with the line it starts on. It no longer leaves closing brackets and inner lines shifted when that line was indented differently from the configured `tabWidth` or nesting depth.

## 0.2.11

- **Configuration help** in English and Brazilian Portuguese, following the VS Code display language: hovering or completing an option in `.tzonebeautiful.json` / `.tzonebeautiful.jsonc`, or reading it in Settings, explains what it does and what each value means.
- **Command names** in the Command Palette are also shown in Brazilian Portuguese.

## 0.2.10

- **Format Selection** now works in JSON and JSONC, formatting the smallest object or array around the selection.
- **JSONC** no longer removes blank lines or trailing spaces inside a multi-line `/* */` comment.
- **JavaScript and TypeScript** no longer fail to format a file when a comment follows a parenthesized multi-line argument, as in `foo((() => {...}) /* c */)`.
- **JSONC** keeps several `//` comments around one comma on separate lines instead of rejecting the file, and no longer indents a value one extra space after a line comment.
- **HTML** tables written on one line stay on one line, `<script>` and `<style>` inside a table are no longer indented one level too deep, and an implied `<colgroup>` is no longer written out.

## 0.2.9

- **HTML** with omitted optional closing tags (`<li>`, `<p>`, `<td>`, ...) now lays out like the same markup with the tags written. A second format no longer changes nested lists, blank lines between siblings are kept, a `tzone-ignore` element no longer gains a blank line on every format, and **Format Selection** stops at the element's content.
- **CLI** now formats dot files and dot folders such as `.vscode/`, `.devcontainer/`, and `.eslintrc.cjs` when expanding a directory or glob. `.git`, `node_modules`, `dist`, `.yarn`, `.pnp.*`, and ignored paths are still skipped.
- **JSON** files with a `.json` extension that allow comments, such as `tsconfig.json` and `.tzonebeautiful.json`, no longer get trailing commas added. `.jsonc` files still follow `trailingComma`. `devcontainer.json` is read as JSONC.
- **TypeScript** conditional types keep the multi-line layout and line comments they were written with.

## 0.2.8

- **JSON and JSONC** files can now be formatted. `tsconfig.json`, `jsconfig.json`, `.vscode/*.json`, and `.jsonc` files keep their comments and trailing commas, strict `.json` stays fail-closed, and a UTF-8 byte order mark is accepted.
- **`.editorconfig`** is now read (`indent_style`, `indent_size`, `tab_width`, `end_of_line`, `max_line_length`, `trim_trailing_whitespace`, `insert_final_newline`) when no `.tzonebeautiful.json` is found. VS Code settings still take priority.
- **VS Code extension** shows a notification with a **Show Output** action when a file is skipped, and the status bar names the error code.
- **CLI** gains `--cache` / `--cache-location` to skip unchanged files and `--init --from-prettier` to migrate a JSON or JSONC Prettier configuration. A path that does not exist now fails with `NOT_FOUND` instead of passing silently, `--check` still lists unformatted files when another file has a parse error, and `dist/` is skipped when a directory is expanded.
- **JavaScript and TypeScript** keep parentheses that change meaning, such as `{ k: (a, b) }`, `c ? (a(), b) : d`, and `a + (b + c)`. A line comment after a comma stays with its item, callbacks and object arguments stay attached to the call (`arr.map((x) => {`), `var a = 1, b = 2` follows the source layout, multi-line enums get a trailing comma, and comments in `if` conditions, after binary operators (`/* @__PURE__ */`), and after a member dot no longer move on a second format.
- **HTML** keeps character references such as `&nbsp;` and `&copy;` exactly as written, no longer inserts an implied `<tbody>`, and no longer adds a line break between adjacent inline elements at the document root.

## 0.2.7

- Fixed automatic quote detection for TypeScript projects. Strings in exported type aliases, export assignments, and namespace or module declarations now contribute to regular string preferences. Type re-exports still contribute to module quote preferences.

## 0.2.6

- **Format Selection** now handles function declarations with `return` and preserves multiline template content in JavaScript, TypeScript, and embedded scripts.
- **JavaScript, TypeScript, and JSX** preserve line comments in arrays, chains, specifiers, parameters, and JSX attributes. Formatting also preserves decorators, ASI boundaries, and conditional type precedence, normalizes class method signatures, and aligns object properties when the object wraps.
- **HTML, CSS, and SCSS** preserve raw fallback text, signed numeric lists, and selector commas after comments. HTML collapse mode respects inline spacing, and quote detection handles module specifiers, JSX type arguments, and SCSS URLs.
- **Configuration** reports file read failures consistently. The repository README example uses the accepted option names and values.

## 0.2.5

- **JS/TS/JSX & Module Support:** Added formatting support for TypeScript CommonJS/namespace statements (`TSImportEqualsDeclaration`, `TSExternalModuleReference`, `TSExportAssignment`, `TSNamespaceExportDeclaration`) and `.cjs` top-level `return`, preserved JSX HTML entities and JSX/chain/container comments, tightened `tzone-ignore-start`/`end` scoping, fixed precedence parentheses, ASI safety with `semicolons: "remove"`, sparse arrays, `StaticBlock`, `.d.ts` / `<T,>` TSX generics, and range-formatting snapping to standalone declarations.
- **HTML, Embedded Blocks & CSS/SCSS:** Hardened HTML fail-closed validation (duplicate attributes, malformed comments, unclosed foreign SVG/MathML tags, stray closing tags), switched embedded `<script>`/`<style>` output to `indentOutput: true` with verbatim multiline preservation, preserved SVG camelCase attributes and inline spacing, and fixed CSS/SCSS unary `+` numbers, `url()`/`https://` scanning, `//` selector/value comments, SassDoc `///`, splats, and quoted map keys.
- **Core, CLI & VS Code Extension:** Fixed EOF and LF-to-CRLF line-edit diffs, `verbatim`/`trimTrailingWhitespace` handling in the Doc printer, UTF-8 BOM + Windows `overrides` globs in `.tzonebeautiful.jsonc`, cross-layer `!` negation in `.tzonebeautifulignore`, CLI `--stdin` flag validation and literal bracketed directory paths, and VS Code language-scoped settings resolution (`[lang]`), status-bar output command, config overwrite handling, and expression-only range unwrapping.

## 0.2.4

- **Generic `ObjectMethod` & Braces Fix:** Placed `typeParameters` after the method key (emitting `map<T>(x: T)` cleanly) and honored `placeOpenBraceOnNewLine` on `ObjectMethod` bodies.
- **Import Specifiers & String Imports:** Wrapped `ImportDefaultSpecifier` and `ImportNamespaceSpecifier` (and namespace local identifiers) with comment preservation, and formatted ES2022 string-literal `ImportSpecifier` names according to `quotes`.
- **Empty Containers & Trailing `//` Idempotency:** Prevented `enum`/`function`/empty-container comments from attaching onto preceding identifiers, added dangling comment rendering for empty `enum`, `namespace`, and `switch` blocks (removing extra inner spaces on `enum Foo {}`), and forced `hardline` before `catch`/`finally`/`while (` when preceded by trailing `//` comments.
- **SCSS `//` Before Closing Paren:** Forced a line break before `)` in `formatTokenList` (`preserveNewlines`) whenever preceded by an SCSS `//` comment so closing parens like `$x: (1 // nota\n);` are never commented out.

## 0.2.3

- **JS/TS Edge-Case & Precedence Fixes:** Enabled `@babel/parser` `decoratorAutoAccessors` and emitted `ClassAccessorProperty` modifiers in valid order (`declare`/`accessibility`/`static`/`abstract`/`override`/`readonly` before `accessor`), preserved comments attached to `else if` branches and block bodies (`withComments` + `"else"` separator), preserved dangling comments inside empty `export {}` statements, added ES2022 string-literal `local` export name formatting (`export { "foo-bar" as baz }`), and added precedence parentheses for non-null assertions (`(x as Foo)!`, `(x satisfies Foo)!`, `(<Foo>x)!`), non-optional access/call over optional chains (`(a?.b).c`, `(a?.b)()`), TS array element types (`(keyof T)[]`, `(infer U)[]`), and TS union/intersection function, constructor, and conditional types.
- **Method Parameter List Formatting:** Unified `ClassMethod`, `ClassPrivateMethod`, and `ObjectMethod` parameters onto `printFunctionParamsDoc` so they honor `lineBreaks.functionParams`, `trailingComma`, and `printWidth` consistently with function declarations and expressions.
- **CSS/SCSS Value & Comment Fixes:** Read SCSS raw `//` value/param strings directly so line comments are preserved accurately and forced a line break after `//` comments in `cssRules: "collapse"` mode so trailing values and `;` are never commented out; prevented unbalanced `)` tokens in multiline CSS custom properties from discarding subsequent tokens.
- **Dependency & Async I/O Cleanup:** Removed unused `postcss-value-parser` from `@the-zone-beautiful/lang-web` and migrated `ConfigLoader` and `IgnoreResolver` to async `node:fs/promises` I/O.

## 0.2.2

- **JS/TS Critical Printer Fixes:** Fixed invalid semicolons in `for`/`for..in`/`for..of` headers with `let`/`const`, eliminated brace duplication in `FunctionExpression` for strict idempotency, prevented duplicate comment errors and enabled `printWidth` wrapping in conditional ternaries, removed infinite recursion in unhandled statement fallbacks (adding explicit `WithStatement` handling), preserved TypeScript class/parameter decorators and modifiers (`public`/`private`/`protected`, `override`, `abstract`, `declare`, `?`, `!`), fixed `export * as ns` and `with { ... }` import/export attributes, added missing operator/TS-type precedence parentheses and ASI-safe `return`/`throw` comment wrapping, and added `printWidth` wrapping for TS unions/intersections plus `semicolons: "preserve"` support on type aliases.
- **JSX Inline Text & Whitespace Preservation:** Preserved significant boundary spaces and kept inline text adjacent to JSX expressions and elements (e.g., `Count is {state1}`) on the same line instead of inserting unwanted line breaks.
- **CSS/SCSS Function Tokenization & Formatting:** Tokenized inside CSS/SCSS functions (preserving quotes inside `url()`/`format()`, preventing comments containing `)` from closing tokens early, and cleanly re-indenting multi-line functions).
- **Core, CLI & VS Code Reliability:** Migrated `ProjectQuoteScanner` and the CLI file runner to async `node:fs/promises` I/O, updated `Set as Default Formatter` to inspect and merge only the targeted workspace or global scope, added whole-document re-parse verification plus `quoteTracker`/status updates to range formatting, made `hasOpenLineComment` template-literal-aware and `computeBrokenGroups` propagate breaks inside `expandedStates`, documented strict fail-closed HTML5 closing-tag behavior, and updated the Marketplace README header to use the horizontal brand lockup.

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

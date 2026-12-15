# Web Languages Engine (HTML, CSS, SCSS) Implementation Plan

> **Execution Guide:** Implement tasks sequentially in TDD order (`- [ ]`). Tasks 1–4 require [01-monorepo-and-core.md](./01-monorepo-and-core.md). Task 5's embedded `<script>` integration tests also require [02-lang-js.md](./02-lang-js.md).

**Goal:** Build `packages/lang-web` supporting HTML5 (including embedded `<script>`/`<style>` delegation with partial fallback), CSS, and SCSS with `preserveBreak`, `htmlWhitespaceSensitivity`, raw comment integrity, `tzone-ignore`, and `findEnclosingRange`.

**Architecture:** `packages/lang-web` (`@the-zone-beautiful/lang-web`) is an ESM workspace package using `parse5` v7 for HTML and `postcss` v8 + `postcss-scss` + `postcss-value-parser` for CSS/SCSS. It NEVER imports `packages/lang-js`, delegating `<script>`/`<style>` formatting exclusively through `FormatContext.formatEmbedded()`.

**Tech Stack:** TypeScript `5.x`, `parse5` v7, `postcss` v8, `postcss-scss`, `postcss-value-parser`, `@the-zone-beautiful/core`, Vitest.

**Spec:** [Technical Spec](../spec.md) (§5, §8) | [PRD](../prd.md) (§7.1, §9.1–§9.4)

## Global Constraints
- `packages/lang-web` MUST NEVER depend on or import `packages/lang-js` or `prettier`.
- `parse5` v7 is pure ESM; `packages/lang-web` MUST use `"type": "module"`.
- Always terminate CSS/SCSS declarations with `;` (including the last declaration in every block).
- HTML attributes honor `quotes` (`"double" | "single" | "preserve"`, default `"double"`).
- Embedded `<script>`/`<style>` syntax errors MUST fall back partially (keep only the broken block raw + push `EMBEDDED_PARSE_FALLBACK` onto `ctx.warnings`), never failing the valid surrounding HTML.

## Review Focus
1. **Fragment false positives (`title="<html>"`, `<!-- <body> -->`, `<script>"<html>"</script>`):** Pinned by `htmlParser.test.ts` verifying `parseFragment` is chosen and no synthetic `<html><head><body>` wrapper is added.
2. **Void / SVG elements vs. unclosed HTML tags (`<br>`, `<img />`, `<svg><path /></svg>` vs `<div />` unclosed):** Pinned by `htmlParser.test.ts` verifying void/SVG succeed while malformed `<div><span></div>` fails closed with `PARSE_ERROR`.
3. **HTML entity & boolean attribute round-trip (`&lt;`, `&amp;`, `disabled`):** Pinned by `htmlPrinter.test.ts` asserting `disabled` stays `disabled` (never `disabled=""`) and `&lt;a&gt;` is never unescaped into `<a>`.
4. **Non-JS `<script>` tags (`application/json`, `application/ld+json`, `importmap`):** Pinned by `htmlPrinter.test.ts` verifying zero `EMBEDDED_PARSE_FALLBACK` warnings are emitted for JSON scripts.
5. **Comments inside CSS/SCSS `raws.selector.raw`, `raws.value.raw`, `raws.params.raw`, plus `url(...)` and `#{...}` protection:** Pinned by `cssParser.test.ts` and `cssPrinter.test.ts`.

---

### File Map
- Create: `packages/lang-web/package.json`, `packages/lang-web/tsconfig.json`, `packages/lang-web/src/index.ts`
- Create: `packages/lang-web/src/html/parser.ts`, `packages/lang-web/src/html/entities.ts`, `packages/lang-web/src/html/ignore.ts`, `packages/lang-web/src/html/printer.ts`, `packages/lang-web/src/html/range.ts`
- Create: `packages/lang-web/src/css/parser.ts`, `packages/lang-web/src/css/tokenizer.ts`, `packages/lang-web/src/css/ignore.ts`, `packages/lang-web/src/css/printer.ts`, `packages/lang-web/src/css/range.ts`
- Create: `fixtures/html/`, `fixtures/css/`, `fixtures/scss/`
- Test: `packages/lang-web/test/htmlParser.test.ts`, `packages/lang-web/test/htmlPrinter.test.ts`, `packages/lang-web/test/cssParser.test.ts`, `packages/lang-web/test/cssPrinter.test.ts`, `packages/lang-web/test/invariants.test.ts`

---

### Task 1: Package Setup & `parse5` v7 HTML Parser + Fail-Closed Guard

**Files:**
- Create: `packages/lang-web/package.json`
- Create: `packages/lang-web/tsconfig.json`
- Create: `packages/lang-web/src/html/parser.ts`
- Test: `packages/lang-web/test/htmlParser.test.ts`

**Interfaces:**
- Consumes: `ParsedUnit` (`@the-zone-beautiful/core`).
- Produces:
  - `HtmlParsedAst`: `{ root: DefaultTreeAdapterMap["document"] | DefaultTreeAdapterMap["documentFragment"]; isFullDocument: boolean; commentCount: number }`
  - `parseHtmlSource(source: string): HtmlParsedAst`
  - `HtmlSyntaxError` (carrying `line`, `column`, `message`)

- [ ] **Step 1: Create `packages/lang-web/package.json` & `tsconfig.json` and run `npm install`**
  Depend on `parse5`, `postcss`, `postcss-scss`, `postcss-value-parser`, and `@the-zone-beautiful/core` (`"type": "module"`, `"main": "./dist/index.js"`, `"types": "./dist/index.d.ts"`, `"exports": { ".": { "types": "./dist/index.d.ts", "import": "./dist/index.js" } }`, `"scripts": { "build": "tsc -p tsconfig.json" }`). `packages/lang-web/tsconfig.json` extends `../../tsconfig.base.json` with `"rootDir": "src"`, `"outDir": "dist"`, `"references": [{ "path": "../core" }]`.
- [ ] **Step 2: Write the failing tests in `packages/lang-web/test/htmlParser.test.ts`**
  Assert:
  - `<div title="<html>"><!-- <body> -->Hello</div>` sets `isFullDocument === false` (`parseFragment`).
  - `<!DOCTYPE html><html><body><p>Hi</p></body></html>` sets `isFullDocument === true` (`parse`).
  - `<br>`, `<img src="a.png">`, and `<svg><path d="M0 0"/></svg>` parse cleanly without false unclosed errors.
  - `<div unclosed` (`eof-in-tag`), `<!-- unclosed`, and `<div><span></div>` throw `HtmlSyntaxError` with `line` and `column`.
- [ ] **Step 3: Run test to verify it fails**
  Run: `npx vitest run packages/lang-web/test/htmlParser.test.ts`
  Expected: FAIL with missing `html/parser.ts`.
- [ ] **Step 4: Implement `parseHtmlSource` in `packages/lang-web/src/html/parser.ts`**
  Implement token-aware full-document detection, `sourceCodeLocationInfo: true`, `onParseError` fatal error classification, and void/SVG/synthetic-node exemptions per Spec §5.1.1–2.
- [ ] **Step 5: Run test to verify it passes**
  Run: `npx vitest run packages/lang-web/test/htmlParser.test.ts`
  Expected: PASS.
- [ ] **Step 6: Commit**
  ```bash
  git add packages/lang-web/package.json packages/lang-web/tsconfig.json packages/lang-web/src/html/parser.ts packages/lang-web/test/htmlParser.test.ts package-lock.json
  git commit -m "feat(lang-web): add parse5 HTML parser with fragment heuristic and fail-closed guard"
  ```

---

### Task 2: HTML Printer, Entities, Whitespace Modes & Embedded Delegation

**Files:**
- Create: `packages/lang-web/src/html/entities.ts`
- Create: `packages/lang-web/src/html/ignore.ts`
- Create: `packages/lang-web/src/html/printer.ts`
- Create: `packages/lang-web/src/html/range.ts`
- Test: `packages/lang-web/test/htmlPrinter.test.ts`

**Interfaces:**
- Consumes: `HtmlParsedAst`, `FormatContext`, `Doc` builders, `verbatim`, `preserveBreak`, `preserveGroup`, `EnclosingRangeMatch` (`@the-zone-beautiful/core`).
- Produces:
  - `printHtmlToDoc(parsed: HtmlParsedAst, ctx: FormatContext): Promise<{ doc: Doc; printedCommentCount: number }>`
  - `findHtmlEnclosingRange(parsed: HtmlParsedAst, startOffset: number, endOffset: number, source: string): EnclosingRangeMatch | null`

- [ ] **Step 1: Write the failing tests in `packages/lang-web/test/htmlPrinter.test.ts`**
  Using a mocked `ctx.formatEmbedded` in unit tests, assert:
  - `htmlWhitespaceSensitivity: "css"` keeps `<span>a</span> <span>b</span>` space and `<span>a</span><span>b</span>` adjacency intact while wrapping block `<div>` children cleanly.
  - `htmlWhitespaceSensitivity: "strict"` vs `"ignore"` behavior.
  - `<pre>`, `<textarea>`, `<code>`, `<kbd>`, `<samp>` remain verbatim via `VerbatimDoc`.
  - `&lt;b&gt; &amp; &quot;` and boolean `disabled` attributes round-trip faithfully; `quotes: "single"` vs `"double"` vs `"preserve"` applies to quoted HTML attributes.
  - `lineBreaks.htmlElements`, `lineBreaks.htmlAttributes`, `maxBlankLines` clamping between block siblings, `bracketSameLine`, `singleAttributePerLine`, and `<!-- tzone-ignore -->` / `<!-- tzone-ignore-start -->`..`end`.
  - `<script>` / `<style lang="scss">` delegate via `ctx.formatEmbedded`; `<script type="application/json">` is NOT sent to `formatEmbedded`; broken embedded `<script>` returns raw block + pushes `EMBEDDED_PARSE_FALLBACK` onto `ctx.warnings`.
  - `findHtmlEnclosingRange` snaps inside an element or returns `embedded` metadata for selections inside `<script>`/`<style>`.
- [ ] **Step 2: Run test to verify it fails**
  Run: `npx vitest run packages/lang-web/test/htmlPrinter.test.ts`
  Expected: FAIL with missing `html/printer.ts`.
- [ ] **Step 3: Implement `entities.ts`, `ignore.ts`, `printer.ts`, and `range.ts`**
  Implement HTML AST-to-Doc printing, async embedded delegation, partial fallback warning emission, and range snapping per Spec §5.1.3–4.
- [ ] **Step 4: Run test to verify it passes**
  Run: `npx vitest run packages/lang-web/test/htmlPrinter.test.ts`
  Expected: PASS.
- [ ] **Step 5: Commit**
  ```bash
  git add packages/lang-web/src/html/entities.ts packages/lang-web/src/html/ignore.ts packages/lang-web/src/html/printer.ts packages/lang-web/src/html/range.ts packages/lang-web/test/htmlPrinter.test.ts
  git commit -m "feat(lang-web): implement HTML printer, entity safety, and embedded partial fallback"
  ```

---

### Task 3: CSS & SCSS Parser, Raw Comment Accounting & Value Tokenizer

**Files:**
- Create: `packages/lang-web/src/css/parser.ts`
- Create: `packages/lang-web/src/css/tokenizer.ts`
- Test: `packages/lang-web/test/cssParser.test.ts`

**Interfaces:**
- Produces:
  - `CssParsedAst`: `{ root: postcss.Root; isScss: boolean; commentCount: number }`
  - `parseCssSource(source: string, languageId: "css" | "scss"): CssParsedAst`
  - `tokenizeCssValue(rawValue: string, isScss: boolean): CssValueToken[]`
  - `CssSyntaxError` (mapped to `PARSE_ERROR` with `line`/`column`)

- [ ] **Step 1: Write the failing tests in `packages/lang-web/test/cssParser.test.ts`**
  Assert:
  - `.css` uses `postcss.parse` (rejecting SCSS `//` comments); `.scss` uses `postcssScss.parse` (accepting `//` comments, `$vars`, `#{...}`, `@mixin`/`@if`/`@else`).
  - `commentCount` includes BOTH AST `Comment` nodes AND inline comments inside `raws.selector.raw`, `raws.value.raw`, and `raws.params.raw`.
  - `tokenizeCssValue` preserves `url(http://example.com/a)` and `#{$prefix}-name` intact without corrupting quotes or splitting `//` inside URLs.
  - Malformed `.css` / `.scss` (`body { color: ;` or unclosed `{`) throws `CssSyntaxError` with `line` and `column`.
- [ ] **Step 2: Run test to verify it fails**
  Run: `npx vitest run packages/lang-web/test/cssParser.test.ts`
  Expected: FAIL with missing `css/parser.ts`.
- [ ] **Step 3: Implement `css/parser.ts` and `css/tokenizer.ts`**
  Implement parser selection, raw inline comment counting, and balanced `postcss-value-parser` + `#{...}` interpolation tokenizer per Spec §5.2.
- [ ] **Step 4: Run test to verify it passes**
  Run: `npx vitest run packages/lang-web/test/cssParser.test.ts`
  Expected: PASS.
- [ ] **Step 5: Commit**
  ```bash
  git add packages/lang-web/src/css/parser.ts packages/lang-web/src/css/tokenizer.ts packages/lang-web/test/cssParser.test.ts
  git commit -m "feat(lang-web): add CSS/SCSS parser with raw comment counting and safe tokenizer"
  ```

---

### Task 4: CSS & SCSS Printer & `findEnclosingRange`

**Files:**
- Create: `packages/lang-web/src/css/ignore.ts`
- Create: `packages/lang-web/src/css/printer.ts`
- Create: `packages/lang-web/src/css/range.ts`
- Test: `packages/lang-web/test/cssPrinter.test.ts`

**Interfaces:**
- Consumes: `CssParsedAst`, `tokenizeCssValue`, `Doc` builders, `preserveBreak`, `preserveGroup`, `EnclosingRangeMatch`.
- Produces:
  - `printCssToDoc(parsed: CssParsedAst, ctx: FormatContext): { doc: Doc; printedCommentCount: number }`
  - `findCssEnclosingRange(parsed: CssParsedAst, startOffset: number, endOffset: number, source: string): EnclosingRangeMatch | null`

- [ ] **Step 1: Write the failing tests in `packages/lang-web/test/cssPrinter.test.ts`**
  Assert:
  - Every CSS/SCSS declaration—including the last declaration in a block—ends with `;`.
  - `lineBreaks.cssRules` (`"preserve" | "collapse" | "expand"`) preserves multi-line selector lists and multi-line `box-shadow` / `grid-template-areas` / `$map: (...)` under `"preserve"`.
  - SCSS nested rules, `&`, `$variables`, `@mixin`, `@include`, `@use`, `@forward`, `@if`/`@else`, `@each`, `@for`, `#{...}`, and `//` vs `/* */` comments.
  - `placeOpenBraceOnNewLine: true` puts `{` and SCSS `@else` on new lines (`}\n@else\n{`).
  - `quotes` (re-escaping inner quotes cleanly while keeping `@charset "utf-8";` always double-quoted per CSS spec), `maxBlankLines`, `preserveEdgeBlankLines`, `/* tzone-ignore */`, and `/* tzone-ignore-start */`..`end`.
  - Inline comments inside selectors/values/at-rule params appear identically in output and match `printedCommentCount`.
  - `findCssEnclosingRange` snaps partial selection to enclosing rule/at-rule.
- [ ] **Step 2: Run test to verify it fails**
  Run: `npx vitest run packages/lang-web/test/cssPrinter.test.ts`
  Expected: FAIL with missing `css/printer.ts`.
- [ ] **Step 3: Implement `css/ignore.ts`, `css/printer.ts`, and `css/range.ts`**
  Implement complete CSS/SCSS AST-to-Doc printing, raw comment rendering, ignore directives, and range snapping per Spec §5.2.
- [ ] **Step 4: Run test to verify it passes**
  Run: `npx vitest run packages/lang-web/test/cssPrinter.test.ts`
  Expected: PASS.
- [ ] **Step 5: Commit**
  ```bash
  git add packages/lang-web/src/css/ignore.ts packages/lang-web/src/css/printer.ts packages/lang-web/src/css/range.ts packages/lang-web/test/cssPrinter.test.ts
  git commit -m "feat(lang-web): implement CSS/SCSS printer, ignore directives, and range snapping"
  ```

---

### Task 5: Web Plugins Export & Cross-Engine Integration Fixture Suite

**Files:**
- Create: `packages/lang-web/src/index.ts`
- Create: `fixtures/html/`, `fixtures/css/`, `fixtures/scss/`
- Test: `packages/lang-web/test/invariants.test.ts`

**Interfaces:**
- Produces:
  - `htmlLanguagePlugin: LanguagePlugin<HtmlParsedAst>`
  - `cssLanguagePlugin: LanguagePlugin<CssParsedAst>`
  - `webLanguagePlugins: readonly LanguagePlugin[]`

- [ ] **Step 1: Write the failing tests in `packages/lang-web/test/invariants.test.ts` and seed fixtures**
  Register `jsLanguagePlugin` (from `@the-zone-beautiful/lang-js`, ONLY in the test harness—never in `packages/lang-web/package.json`), `htmlLanguagePlugin`, and `cssLanguagePlugin` in `FormatterRegistry`. Assert:
  - All `fixtures/{html,css,scss}/` golden inputs match expected outputs (including real HTML with embedded `<script>`, `<script lang="ts">`, `<style>`, and `<style lang="scss">`).
  - Broken template interpolation inside HTML `<script>const x = {{ bad }};</script>` preserves that `<script>` raw, formats surrounding HTML, and returns `warnings[0].code === "EMBEDDED_PARSE_FALLBACK"`.
  - Double-pass idempotency across `"preserve"`, `"collapse"`, `"expand"` for all fixtures.
  - Comment parity, CRLF preservation (`endOfLine: "auto"`), and fail-closed `PARSE_ERROR` on broken HTML/CSS/SCSS fixtures.
- [ ] **Step 2: Run test to verify it fails**
  Run: `npx vitest run packages/lang-web/test/invariants.test.ts`
  Expected: FAIL with missing `packages/lang-web/src/index.ts`.
- [ ] **Step 3: Implement `packages/lang-web/src/index.ts`**
  Export `htmlLanguagePlugin`, `cssLanguagePlugin`, and `webLanguagePlugins` implementing `LanguagePlugin` (`parse`, `async printToDoc`, `verifyReparse`, `findEnclosingRange`).
- [ ] **Step 4: Run full `packages/lang-web` tests and build**
  Run: `npm run build --workspace=@the-zone-beautiful/core; npm run build --workspace=@the-zone-beautiful/lang-js; npx vitest run packages/lang-web; npm run build --workspace=@the-zone-beautiful/lang-web`
  Expected: PASS.
- [ ] **Step 5: Commit**
  ```bash
  git add packages/lang-web/src/index.ts packages/lang-web/test/invariants.test.ts fixtures/html fixtures/css fixtures/scss
  git commit -m "feat(lang-web): export HTML/CSS/SCSS plugins and verify cross-engine invariants"
  ```

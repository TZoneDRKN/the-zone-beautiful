# JavaScript / JSX / TypeScript / TSX Engine Implementation Plan

> **Execution Guide:** Implement tasks sequentially in TDD order (`- [ ]`). Requires [01-monorepo-and-core.md](./01-monorepo-and-core.md) to be complete.

**Goal:** Build `packages/lang-js` providing AST parsing, single-owner comment attachment, `tzone-ignore` directives, customizable Doc IR printing (including `preserveBreak` and JSX `returnParentheses`), `findEnclosingRange`, and invariant verification for JS, JSX, TS, and TSX.

**Architecture:** `packages/lang-js` is an ESM workspace package (`@the-zone-beautiful/lang-js`) wrapping `@babel/parser` with strict plugin matrices, deterministic token-aware comment ownership, and modular AST-to-Doc printers exported via `jsLanguagePlugin: LanguagePlugin<JsParsedAst>`.

**Tech Stack:** TypeScript `5.x`, `@babel/parser`, `@babel/types`, `@the-zone-beautiful/core`, Vitest.

**Spec:** [Technical Spec](../spec.md) (§4, §8) | [PRD](../prd.md) (§7.1, §9.1–§9.3)

## Global Constraints
- Zero Prettier dependency.
- `.ts`, `.mts`, `.cts`, `.d.ts`, `.d.mts`, `.d.cts` MUST NEVER enable `"jsx"` in `@babel/parser`.
- `.mjs` and `.mts` MUST use `sourceType: "module"` (supporting top-level `await`).
- `.d.ts`, `.d.mts`, `.d.cts` MUST pass `["typescript", { dts: true }]`.
- `attachComment: false` and `errorRecovery: false` MUST always be passed to `@babel/parser`.
- `verifyReparse()` MUST use the identical plugin matrix and `decorators-legacy` fallback as `parse()`.

## Review Focus
1. **Comment jumping across `,`, `?`, `:`, `;` (`foo(a, /* c */ b)` or `a ? /* c */ b : c`):** Pinned by `comments.test.ts` asserting comments stay attached to the following node when separated by punctuation tokens.
2. **Idempotency of defensive `;` with `EmptyStatement` (`;(fn())` and `semicolons: "preserve" | "remove"`):** Pinned by `statements.test.ts` verifying double-pass `format(format(";(fn())")) === ";(fn())"` and `<Type>x` ASI guard in `.ts`.
3. **Top-level `await` in `.mjs`/`.mts` and ambient modules in `.d.ts`:** Pinned by `parser.test.ts`.
4. **Motivating JSX multi-line preservation (`<div className={styles.wrapper}>\n  {props.children}\n</div>;`) across `preserve` / `collapse` / `expand` and `returnParentheses` modes:** Pinned by `jsx.test.ts` and `fixtures/jsx/`.
5. **Restoring raw escape sequences in `StringLiteral` (`\x41`, `'use strict'`) and `TemplateLiteral` verbatim newlines:** Pinned by `expressions.test.ts`.

---

### File Map
- Create: `packages/lang-js/package.json`, `packages/lang-js/tsconfig.json`, `packages/lang-js/src/index.ts`
- Create: `packages/lang-js/src/parser.ts`, `packages/lang-js/src/comments.ts`, `packages/lang-js/src/ignore.ts`, `packages/lang-js/src/range.ts`
- Create: `packages/lang-js/src/printer/index.ts`, `packages/lang-js/src/printer/parens.ts`, `packages/lang-js/src/printer/statements.ts`, `packages/lang-js/src/printer/expressions.ts`, `packages/lang-js/src/printer/typescript.ts`, `packages/lang-js/src/printer/collections.ts`, `packages/lang-js/src/printer/chains.ts`, `packages/lang-js/src/printer/jsx.ts`
- Create: `fixtures/js/`, `fixtures/jsx/`, `fixtures/ts/`, `fixtures/tsx/`
- Test: `packages/lang-js/test/parser.test.ts`, `packages/lang-js/test/comments.test.ts`, `packages/lang-js/test/statements.test.ts`, `packages/lang-js/test/collections.test.ts`, `packages/lang-js/test/jsx.test.ts`, `packages/lang-js/test/invariants.test.ts`

---

### Task 1: Package Setup & `@babel/parser` Wrapper

**Files:**
- Create: `packages/lang-js/package.json`
- Create: `packages/lang-js/tsconfig.json`
- Create: `packages/lang-js/src/parser.ts`
- Test: `packages/lang-js/test/parser.test.ts`

**Interfaces:**
- Consumes: `LanguageId`, `ParsedUnit` (`@the-zone-beautiful/core`).
- Produces:
  - `JsParsedAst`: `{ file: t.File; comments: readonly AttachedComment[]; usedLegacyDecorators: boolean }`
  - `parseJsSource(source: string, languageId: LanguageId, filePath?: string): { file: t.File; usedLegacyDecorators: boolean }`
  - `JsSyntaxError` (carrying `line`, `column`, `message` mapped to `PARSE_ERROR`)

- [ ] **Step 1: Create `packages/lang-js/package.json` & `tsconfig.json` and run `npm install`**
  Depend on `@babel/parser`, `@babel/types`, and `@the-zone-beautiful/core` (`"type": "module"`, `"main": "./dist/index.js"`, `"types": "./dist/index.d.ts"`, `"exports": { ".": { "types": "./dist/index.d.ts", "import": "./dist/index.js" } }`, `"scripts": { "build": "tsc -p tsconfig.json" }`). `packages/lang-js/tsconfig.json` extends `../../tsconfig.base.json` with `"rootDir": "src"`, `"outDir": "dist"`, `"references": [{ "path": "../core" }]`.
- [ ] **Step 2: Write the failing tests in `packages/lang-js/test/parser.test.ts`**
  Assert:
  - `.ts` parses `<string>value` cleanly (JSX disabled) while `.tsx` parses `<div />` cleanly.
  - `.mjs` and `.mts` parse top-level `await Promise.resolve(1);` without `import`/`export`.
  - `.d.ts` parses `declare module "foo" { export const x: number; }` with `{ dts: true }`.
  - Legacy `@decorator class A {}` triggers fallback and sets `usedLegacyDecorators: true`.
  - Invalid syntax (`const x = ;`) throws `JsSyntaxError` with 1-based `line` and `column`.
- [ ] **Step 3: Run test to verify it fails**
  Run: `npx vitest run packages/lang-js/test/parser.test.ts`
  Expected: FAIL with missing `parser.ts`.
- [ ] **Step 4: Implement `parseJsSource` in `packages/lang-js/src/parser.ts`**
  Implement exact plugin matrix, `sourceType`, `dts`, `attachComment: false`, `errorRecovery: false`, and `decorators-legacy` retry per Spec §4.1.
- [ ] **Step 5: Run test to verify it passes**
  Run: `npx vitest run packages/lang-js/test/parser.test.ts`
  Expected: PASS.
- [ ] **Step 6: Commit**
  ```bash
  git add packages/lang-js/package.json packages/lang-js/tsconfig.json packages/lang-js/src/parser.ts packages/lang-js/test/parser.test.ts package-lock.json
  git commit -m "feat(lang-js): add Babel parser wrapper with extension matrix and legacy decorator fallback"
  ```

---

### Task 2: Single-Owner Token-Aware Comment Attachment & `tzone-ignore` Scanner

**Files:**
- Create: `packages/lang-js/src/comments.ts`
- Create: `packages/lang-js/src/ignore.ts`
- Test: `packages/lang-js/test/comments.test.ts`

**Interfaces:**
- Consumes: `t.File`, `Doc`, `verbatim` (`@the-zone-beautiful/core`).
- Produces:
  - `CommentAttachmentMap`: `{ leading: WeakMap<t.Node, IndexedComment[]>; trailing: WeakMap<t.Node, IndexedComment[]>; dangling: WeakMap<t.Node, IndexedComment[]> }`
  - `attachCommentsSingleOwner(ast: t.File): { attachments: CommentAttachmentMap; totalCount: number }`
  - `CommentTracker` (`markPrinted(id: number)`, `markRangePrinted(start: number, end: number)`, `assertAllPrinted(): number`)
  - `isNodeIgnored(node: t.Node, attachments: CommentAttachmentMap): boolean`
  - `collectIgnoreRanges(comments: readonly IndexedComment[], parentBody: readonly t.Node[]): IgnoreSpan[]`

- [ ] **Step 1: Write the failing tests in `packages/lang-js/test/comments.test.ts`**
  Assert:
  - Every `ast.comments` entry receives exactly ONE owner (`leading`, `trailing`, or `dangling`).
  - `foo(a, /* c */ b)` attaches `/* c */` as `leading` on `b` (because `,` token sits between `a` and `/* c */`).
  - `a ? /* c */ b : c` attaches `/* c */` as `leading` on `b`.
  - Empty `{ /* empty */ }`, `[]`, `class C {}`, `import { /* c */ } from "x"`, and `return /* c */;` attach `dangling` comments on the enclosing container/statement.
  - `CommentTracker.markPrinted(0)` twice throws an error.
  - `// tzone-ignore` and `// tzone-ignore-start`..`// tzone-ignore-end` detect exact slices and account for directive + enclosed comment IDs.
- [ ] **Step 2: Run test to verify it fails**
  Run: `npx vitest run packages/lang-js/test/comments.test.ts`
  Expected: FAIL with missing `comments.ts` / `ignore.ts`.
- [ ] **Step 3: Implement `comments.ts` and `ignore.ts`**
  Implement token-aware single-owner attachment using `ast.tokens` and `ast.comments`, `CommentTracker`, and `tzone-ignore` / `{/* tzone-ignore */}` / `start..end` detection per Spec §4.2–§4.3.
- [ ] **Step 4: Run test to verify it passes**
  Run: `npx vitest run packages/lang-js/test/comments.test.ts`
  Expected: PASS.
- [ ] **Step 5: Commit**
  ```bash
  git add packages/lang-js/src/comments.ts packages/lang-js/src/ignore.ts packages/lang-js/test/comments.test.ts
  git commit -m "feat(lang-js): implement single-owner token-aware comment attachment and tzone-ignore"
  ```

---

### Task 3: Core JS/TS Statements, Expressions, Precedence & ASI Printer

**Files:**
- Create: `packages/lang-js/src/printer/index.ts`
- Create: `packages/lang-js/src/printer/parens.ts`
- Create: `packages/lang-js/src/printer/statements.ts`
- Create: `packages/lang-js/src/printer/expressions.ts`
- Create: `packages/lang-js/src/printer/typescript.ts`
- Test: `packages/lang-js/test/statements.test.ts`

**Interfaces:**
- Consumes: `Doc` builders, `verbatim`, `ResolvedConfig`, `CommentAttachmentMap`, `CommentTracker`, `IgnoreSpan`.
- Produces:
  - `printAstToDoc(parsed: JsParsedAst, source: string, config: ResolvedConfig): { doc: Doc; printedCommentCount: number }`
  - `needsParens(node: t.Expression, parent: t.Node, key?: string): boolean`

- [ ] **Step 1: Write the failing tests in `packages/lang-js/test/statements.test.ts`**
  Assert:
  - `#!/usr/bin/env node` hashbang preserved at line 0.
  - `const x = (1 + 2)` -> `const x = 1 + 2;`, while `const y = (a + b) * c` keeps parens.
  - `StringLiteral` preserves `'use strict'` and `\x41` escape fidelity across quote normalization; `TemplateLiteral` preserves internal blank lines via `verbatim`.
  - `arrowParens: "preserve"` keeps `(x) => x` vs `x => x` via `ast.tokens`.
  - `semicolons: "remove"` and `"preserve"` emit defensive `;` before `(`, `[`, `` ` ``, `+`, `-`, `/`, and `<` in `.ts`; `;(fn())` formats idempotently (`EmptyStatement` suppressed, `while (cond);` kept).
  - `placeOpenBraceOnNewLine: true` outputs Allman `}\nelse\n{`, `}\ncatch (e)\n{`, `}\nfinally\n{`.
  - `maxBlankLines: 1` and `preserveEdgeBlankLines: true` (after `{` and before `}`, never at file top/bottom).
  - `TSInterfaceDeclaration`, `TSTypeAliasDeclaration`, `TSEnumDeclaration`, `TSAsExpression`, `TSSatisfiesExpression`, generics, `TSInterfaceBody` semicolons (`{ a: number; b: string }` single-line multiple members vs multi-line `semicolons: "remove"`), and `bracketSpacing: true | false` on TS object types (`{ a: number }` vs `{a: number}`).
- [ ] **Step 2: Run test to verify it fails**
  Run: `npx vitest run packages/lang-js/test/statements.test.ts`
  Expected: FAIL with missing printer files.
- [ ] **Step 3: Implement `printer/index.ts`, `parens.ts`, `statements.ts`, `expressions.ts`, and `typescript.ts`**
  Cover all core JS/TS statements, declarations, expressions, TS types, comment wrappers (leading/trailing/`lineSuffix`/dangling), and ignore ranges per Spec §4.4.B–C.
- [ ] **Step 4: Run test to verify it passes**
  Run: `npx vitest run packages/lang-js/test/statements.test.ts`
  Expected: PASS.
- [ ] **Step 5: Commit**
  ```bash
  git add packages/lang-js/src/printer/index.ts packages/lang-js/src/printer/parens.ts packages/lang-js/src/printer/statements.ts packages/lang-js/src/printer/expressions.ts packages/lang-js/src/printer/typescript.ts packages/lang-js/test/statements.test.ts
  git commit -m "feat(lang-js): implement core JS/TS statements, expressions, parens, and ASI printer"
  ```

---

### Task 4: Container-Level `preserveBreak` Constructs & Property Alignment

**Files:**
- Create: `packages/lang-js/src/printer/collections.ts`
- Create: `packages/lang-js/src/printer/chains.ts`
- Modify: `packages/lang-js/src/printer/index.ts`
- Test: `packages/lang-js/test/collections.test.ts`

**Interfaces:**
- Consumes: `preserveBreak`, `preserveGroup`, `hasLineBreakBetween` (`@the-zone-beautiful/core`).
- Produces:
  - `printDelimitedList(...)` (for `objectLiteral`, `arrayLiteral`, `functionParams`, `callArgs`, `imports`)
  - `printMethodChain(...)`, `printConditionalExpression(...)`, `printAlignedObjectProperties(...)`

- [ ] **Step 1: Write the failing tests in `packages/lang-js/test/collections.test.ts`**
  Assert:
  - `{ a: 1, b: 2,\n c: 3 }` under `"preserve"` expands 1 property per line; `{ a: 1, b: 2 }` stays 1 line; `"collapse"` collapses multi-line within `printWidth`; `"expand"` always expands non-empty lists. Verify the exact same `preserve` / `collapse` / `expand` behavior for `arrayLiteral`, `functionParams`, `callArgs`, and `imports`.
  - `bracketSpacing: true` vs `false` across `ObjectExpression`, `ObjectPattern`, `ImportDeclaration` named specifiers, and `ExportNamedDeclaration`.
  - `trailingComma`: `"es5"`, `"all"` (never trailing comma on `...rest` parameters/elements), `"none"`, `"preserve"`.
  - `methodChains` (`a().b().c()`): multi-line preserved vs single-line kept flat.
  - `ternary` (`cond ? a : b`) nested trees preserved under `"preserve"`.
  - `alignObjectProperties: "colon"` and `"value"` reset alignment across blank lines, comments, `...spread`, `{ shorthand }`, `[computed]`, and multi-line values.
- [ ] **Step 2: Run test to verify it fails**
  Run: `npx vitest run packages/lang-js/test/collections.test.ts`
  Expected: FAIL with missing `collections.ts` / `chains.ts`.
- [ ] **Step 3: Implement `collections.ts` and `chains.ts` and wire into `printer/index.ts`**
  Enforce container-level `preserveBreak` expansion, `RestElement` comma guards, and partitioned property alignment per Spec §3.2 & §4.4.C.
- [ ] **Step 4: Run test to verify it passes**
  Run: `npx vitest run packages/lang-js/test/collections.test.ts`
  Expected: PASS.
- [ ] **Step 5: Commit**
  ```bash
  git add packages/lang-js/src/printer/collections.ts packages/lang-js/src/printer/chains.ts packages/lang-js/src/printer/index.ts packages/lang-js/test/collections.test.ts
  git commit -m "feat(lang-js): implement container preserveBreak, chains, ternaries, and alignment"
  ```

---

### Task 5: JSX / TSX Printer & `returnParentheses`

**Files:**
- Create: `packages/lang-js/src/printer/jsx.ts`
- Modify: `packages/lang-js/src/printer/index.ts`
- Modify: `packages/lang-js/src/printer/statements.ts`
- Test: `packages/lang-js/test/jsx.test.ts`

**Interfaces:**
- Produces:
  - `printJsxElement(...)`, `printJsxFragment(...)`, `printJsxAttributes(...)`, `printJsxReturn(...)`

- [ ] **Step 1: Write the failing tests in `packages/lang-js/test/jsx.test.ts`**
  Assert:
  - Motivating PRD fixture: `<div className={styles.wrapper}>\n        {props.children}\n        </div>;` inside `return` formats as `return (\n    <div className={styles.wrapper}>\n        {props.children}\n    </div>\n);` with `returnParentheses: "auto"`, and without parens (opening `<div>` on `return ` line) with `returnParentheses: "omit-single-root"`.
  - Single-line `return <div className={styles.wrapper}>{props.children}</div>;` stays single-line under `"auto"` and wraps under `"always"`.
  - `lineBreaks.jsxElement: "collapse"` collapses the multi-line fixture onto one line.
  - `jsxAttributes` measures `hasAttrBreak` strictly between `opening.name.end` and last attribute end (excluding `>` under `bracketSameLine: true`).
  - `singleAttributePerLine`, `bracketSameLine`, `jsxQuotes`, JSX spread props, significant inline text whitespace (`<span>Hello </span><strong>World</strong>`), and `{/* tzone-ignore */}`.
- [ ] **Step 2: Run test to verify it fails**
  Run: `npx vitest run packages/lang-js/test/jsx.test.ts`
  Expected: FAIL with missing `jsx.ts`.
- [ ] **Step 3: Implement `printer/jsx.ts` and hook `ReturnStatement` JSX wrapping**
  Implement exact JSX layout, attribute breaking, quote normalization, and `returnParentheses` modes per Spec §4.4.A.
- [ ] **Step 4: Run test to verify it passes**
  Run: `npx vitest run packages/lang-js/test/jsx.test.ts`
  Expected: PASS.
- [ ] **Step 5: Commit**
  ```bash
  git add packages/lang-js/src/printer/jsx.ts packages/lang-js/src/printer/index.ts packages/lang-js/src/printer/statements.ts packages/lang-js/test/jsx.test.ts
  git commit -m "feat(lang-js): implement JSX/TSX printer with preserveBreak and returnParentheses"
  ```

---

### Task 6: `findEnclosingRange`, Plugin Export & Invariant Fixture Suite

**Files:**
- Create: `packages/lang-js/src/range.ts`
- Create: `packages/lang-js/src/index.ts`
- Create: `fixtures/js/`, `fixtures/jsx/`, `fixtures/ts/`, `fixtures/tsx/`
- Test: `packages/lang-js/test/invariants.test.ts`

**Interfaces:**
- Produces:
  - `findJsEnclosingRange(parsed: JsParsedAst, startOffset: number, endOffset: number, source: string): EnclosingRangeMatch | null`
  - `jsLanguagePlugin: LanguagePlugin<JsParsedAst>`

- [ ] **Step 1: Write the failing tests in `packages/lang-js/test/invariants.test.ts` and seed fixtures**
  Create golden fixture pairs across `fixtures/{js,jsx,ts,tsx}/` plus broken-syntax inputs (`const x = ;`, `<div>unclosed`, `const a: = 1;`). Assert:
  - All golden fixtures match expected outputs.
  - Double-pass idempotency across `"preserve"`, `"collapse"`, and `"expand"` on every fixture.
  - Comment count/text parity + CRLF preservation (`endOfLine: "auto"`).
  - Fail-closed `PARSE_ERROR` on all broken-syntax files.
  - `findEnclosingRange` snaps partial selection inside a function or `{ a: 1 }` object property cleanly and sets `isExpressionOnly` when needed.
- [ ] **Step 2: Run test to verify it fails**
  Run: `npx vitest run packages/lang-js/test/invariants.test.ts`
  Expected: FAIL with missing `range.ts` / `index.ts`.
- [ ] **Step 3: Implement `range.ts` and `packages/lang-js/src/index.ts`**
  Export `jsLanguagePlugin` implementing `LanguagePlugin<JsParsedAst>` (`parse`, `async printToDoc`, `verifyReparse`, `findEnclosingRange`).
- [ ] **Step 4: Run full `packages/lang-js` tests and build**
  Run: `npm run build --workspace=@the-zone-beautiful/core; npx vitest run packages/lang-js; npm run build --workspace=@the-zone-beautiful/lang-js`
  Expected: PASS (100% tests and `tsc` declaration emit green).
- [ ] **Step 5: Commit**
  ```bash
  git add packages/lang-js/src/range.ts packages/lang-js/src/index.ts packages/lang-js/test/invariants.test.ts fixtures/js fixtures/jsx fixtures/ts fixtures/tsx
  git commit -m "feat(lang-js): add range snapping, jsLanguagePlugin, and JS/TS/JSX invariant fixtures"
  ```

# V1 Implementation Plans: `the-zone-beautiful`

> **Execution Guide:** Implement each plan in TDD order using the checkbox (`- [ ]`) steps. Do not advance past a task until its verification command exits `0`.

## Traceability
- **Product Requirements:** [PRD (v1.2)](../prd.md)
- **Technical Specification:** [Technical Spec (v1.2)](../spec.md)
- **Repository:** `git@github.com:TZoneDRKN/the-zone-beautiful.git`

## Execution Order & Dependency Graph

```text
  [01-monorepo-and-core.md]
             |
     +-------+-------+
     |               |
     v               v
[02-lang-js.md]  [03-lang-web.md]   <-- May be built in parallel after Plan 01;
     |               |                  Plan 03's HTML <script> integration fixture
     +-------+-------+                  requires Plan 02 to be complete.
             |
             v
       [04-cli.md]
             |
             v
[05-vscode-extension-and-release.md]
```

| Plan | Package / Scope | Key Exit Gate |
| :--- | :--- | :--- |
| [01-monorepo-and-core.md](./01-monorepo-and-core.md) | Root workspace, JSON Schema, `packages/core` (`Doc IR`, printer, config/ignore, plugin orchestrator, Myers `LineEdit`) | `npx vitest run packages/core` + `npm run typecheck` |
| [02-lang-js.md](./02-lang-js.md) | `packages/lang-js` (JS, JSX, TS, TSX via `@babel/parser`, single-owner comments, `tzone-ignore`, `returnParentheses`, `alignObjectProperties`, `findEnclosingRange`) | `npx vitest run packages/lang-js` + JS/JSX/TS/TSX idempotency & fail-closed suites |
| [03-lang-web.md](./03-lang-web.md) | `packages/lang-web` (HTML via `parse5` v7, CSS/SCSS via `postcss`/`postcss-scss`, embedded `<script>`/`<style>` delegation & partial fallback) | `npx vitest run packages/lang-web` + HTML/CSS/SCSS idempotency & embedded suites |
| [04-cli.md](./04-cli.md) | `packages/cli` (`tzone-beautiful` / `tzb` binary: `--write`, `--check`, `--stdin`, `--init`, `.gitignore`/`.tzonebeautifulignore`) | `npx vitest run packages/cli` + spawned process exit code tests (`0`/`1`/`2`) |
| [05-vscode-extension-and-release.md](./05-vscode-extension-and-release.md) | `packages/vscode-extension`, `esbuild` CJS bundle, `.vsix` packaging (`<= 3 MB`), Extension Host tests, `<= 50 ms` p95 benchmark, GitHub Actions CI | `npm test` + `npm run audit:release` + Extension Host smoke suite |

## Global Verification Commands
Run at the repository root after completing all 5 plans:
```powershell
npm run typecheck
npm test
npm run build
npm run audit:release
npm run test:e2e
npm run bench
```

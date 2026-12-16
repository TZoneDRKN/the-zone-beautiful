import { describe, expect, it } from "vitest";
import {
  BUILT_IN_DEFAULTS,
  FormatterRegistry,
  formatDocument,
  type AutoQuoteHints,
  type ResolvedConfig
} from "@the-zone-beautiful/core";
import { jsLanguagePlugin } from "../src/index.js";

function makeRegistry(): FormatterRegistry {
  const registry = new FormatterRegistry();
  registry.register(jsLanguagePlugin);
  return registry;
}

async function runJs(
  source: string,
  overrides: Partial<ResolvedConfig> = {},
  languageId: "javascript" | "javascriptreact" | "typescript" | "typescriptreact" = "typescriptreact",
  autoQuoteHints?: AutoQuoteHints
): Promise<string> {
  const registry = makeRegistry();
  const config: ResolvedConfig = { ...BUILT_IN_DEFAULTS, ...overrides };
  const first = await formatDocument(registry, {
    source,
    languageId,
    config,
    ...(autoQuoteHints !== undefined ? { autoQuoteHints } : {})
  });
  expect(first.ok).toBe(true);
  if (!first.ok) {
    throw new Error(first.error.message);
  }
  const second = await formatDocument(registry, {
    source: first.formatted,
    languageId,
    config,
    ...(autoQuoteHints !== undefined ? { autoQuoteHints } : {})
  });
  expect(second.ok).toBe(true);
  if (second.ok) {
    expect(second.formatted).toBe(first.formatted);
  }
  return first.formatted;
}

describe("v0.2.0 smart quotes, auto categories, quoteProps & operatorPosition", () => {
  it("preserves fewest-escapes quotes for '\" \"' and \"don't\"", async () => {
    const outDouble = await runJs(
      `const a = '" "';\nconst b = 'hello';\n`,
      { quotes: "double" },
      "typescript"
    );
    expect(outDouble).toBe(`const a = '" "';\nconst b = "hello";\n`);

    const outSingle = await runJs(
      `const a = "don't";\nconst b = "hello";\n`,
      { quotes: "single" },
      "typescript"
    );
    expect(outSingle).toBe(`const a = "don't";\nconst b = 'hello';\n`);
  });

  it("handles JSX mixed quotes/entities safely and separates js quotes from jsxQuotes", async () => {
    const out = await runJs(
      `const msg = 'a "b"';\nconst el = <Button className="btn" title='Say "hi"' raw='a "b" &apos;c&apos;' label={'expr'} />;\n`,
      { quotes: "single", jsxQuotes: "double" },
      "typescriptreact"
    );
    expect(out).toBe(
      `const msg = 'a "b"';\nconst el = <Button className="btn" title='Say "hi"' raw='a "b" &apos;c&apos;' label={'expr'} />;\n`
    );
  });

  it("ignores neutral forced-opposite strings when anchoring quotes: auto (file mode)", async () => {
    const out = await runJs(
      `const msg = "don't";\nconst a = 'ok';\nconst b = "fix";\n`,
      { quotes: "auto", autoQuoteMode: "file" },
      "typescript"
    );
    expect(out).toBe(`const msg = "don't";\nconst a = 'ok';\nconst b = 'fix';\n`);
  });

  it("isolates jsImports, jsStrings, and jsxAttributes under auto mode and honors autoQuoteHints", async () => {
    const fileScoped = await runJs(
      `import A from "./A";\nimport B from './B';\nconst x = 'one';\nconst y = "two";\nexport const App = () => <div className="box" id='root' />;\n`,
      { quotes: "auto", jsxQuotes: "auto", autoQuoteMode: "file" },
      "typescriptreact"
    );
    expect(fileScoped).toBe(
      `import A from "./A";\nimport B from "./B";\nconst x = 'one';\nconst y = 'two';\nexport const App = () => <div className="box" id="root" />;\n`
    );

    const projectScoped = await runJs(
      `import A from "./A";\nconst x = "one";\nexport const App = () => <div className='box' />;\n`,
      { quotes: "auto", jsxQuotes: "auto", autoQuoteMode: "project-majority" },
      "typescriptreact",
      { jsImports: "single", jsStrings: "single", jsxAttributes: "double" }
    );
    expect(projectScoped).toBe(
      `import A from './A';\nconst x = 'one';\nexport const App = () => <div className="box" />;\n`
    );
  });

  it("supports quoteProps preserve, as-needed, and consistent cleanly with alignObjectProperties", async () => {
    const src = `const cfg = {\n    "foo": 1,\n    bar: 2,\n    "baz-qux": 3\n};\n`;
    const asNeeded = await runJs(src, { quoteProps: "as-needed", quotes: "single" }, "typescript");
    expect(asNeeded).toBe(`const cfg = {\n    foo: 1,\n    bar: 2,\n    'baz-qux': 3,\n};\n`);

    const consistent = await runJs(
      `const obj = {\n    short: 1,\n    "longer-key": 2,\n};\nconst { "short": renamed, ...rest } = obj;\nconst sh = { short };\nconst num = { 0: "x", bar: 2 };\n`,
      {
        quoteProps: "consistent",
        alignObjectProperties: "colon",
        quotes: "auto",
        autoQuoteMode: "file"
      },
      "typescript"
    );
    expect(consistent).toBe(
      `const obj = {\n    "short"     : 1,\n    "longer-key": 2,\n};\nconst { "short": renamed, ...rest } = obj;\nconst sh = { short };\nconst num = { 0: "x", bar: 2 };\n`
    );
  });

  it("supports operatorPosition end and start with partial manual line breaks and printWidth wrapping", async () => {
    const partial = `const ok = a && b &&\n    c && d;\n`;
    expect(await runJs(partial, { operatorPosition: "end" }, "typescript")).toBe(
      `const ok = a && b &&\n    c && d;\n`
    );
    expect(await runJs(partial, { operatorPosition: "start" }, "typescript")).toBe(
      `const ok = a && b\n    && c && d;\n`
    );

    const longExpr = `const total = firstLongIdentifier + secondLongIdentifier + thirdLongIdentifier;\n`;
    const wrappedStart = await runJs(
      longExpr,
      { operatorPosition: "start", printWidth: 45 },
      "typescript"
    );
    expect(wrappedStart).toContain("\n    + ");
  });
});

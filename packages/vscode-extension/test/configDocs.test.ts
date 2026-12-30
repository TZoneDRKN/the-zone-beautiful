import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const extensionDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const readJson = (path: string): any => JSON.parse(readFileSync(resolve(extensionDir, path), "utf8"));

// The extension build stages the schemas from the repository root, which is where they are edited.
const readSchema = (url: string): ReturnType<typeof readJson> => readJson(`../../${url.slice("./".length)}`);

const manifest = readJson("package.json");
const settings = Object.entries<Record<string, unknown>>(manifest.contributes.configuration.properties);

describe.each(["", ".pt-br"])("configuration help texts (package.nls%s.json)", (locale) => {
  const nls: Record<string, string> = readJson(`package.nls${locale}.json`);
  const schema = readSchema(nls["schema.url"]!);
  const options = schema.definitions.formattingOptions.properties;
  const lineBreaks = schema.definitions.lineBreaks.properties;

  it("translates every placeholder in the manifest", () => {
    const placeholders = [...JSON.stringify(manifest.contributes).matchAll(/%([^%"]+)%/g)].map((m) => m[1]!);
    expect(placeholders.length).toBeGreaterThan(0);
    expect(placeholders.filter((key) => !nls[key])).toEqual([]);
  });

  it("describes every setting and every value it accepts", () => {
    for (const [name, setting] of settings) {
      const values = setting["enum"] as unknown[] | undefined;
      expect(setting["description"], name).toMatch(/^%.+%$/);
      expect((setting["enumDescriptions"] as unknown[] | undefined)?.length, name).toBe(values?.length);
    }
  });

  it("explains every config file option with the same text as its setting", () => {
    const entries = [
      ...Object.entries(options).filter(([key]) => key !== "lineBreaks"),
      ...Object.entries(lineBreaks).map(([key, value]) => [`lineBreaks.${key}`, value] as const)
    ] as Array<[string, { description?: string; enum?: string[]; enumDescriptions?: string[] }]>;

    for (const [key, option] of entries) {
      const setting = manifest.contributes.configuration.properties[`theZoneBeautiful.${key}`];
      const text = (placeholder: string): string => nls[placeholder.slice(1, -1)]!;
      expect(option.description, key).toBe(text(setting.description));
      expect(option.enum, key).toEqual(setting.enum);
      expect(option.enumDescriptions, key).toEqual(setting.enumDescriptions?.map(text));
    }
    for (const [key, property] of Object.entries<{ $ref?: string; description?: string }>(schema.properties)) {
      if (!property.$ref?.startsWith("#/definitions/formattingOptions/")) {
        expect(property.description, key).toBeTruthy();
      }
    }
  });
});

describe("configuration schemas", () => {
  it("differ between languages only in their help texts", () => {
    const textKeys = new Set(["$id", "description", "enumDescriptions"]);
    const strip = (value: unknown): unknown =>
      JSON.parse(JSON.stringify(value, (key, v: unknown) => (textKeys.has(key) ? undefined : v)));
    expect(strip(readSchema("./schemas/tzonebeautiful.schema.pt-br.json"))).toEqual(
      strip(readSchema("./schemas/tzonebeautiful.schema.json"))
    );
  });
});

it("translates every runtime message of the extension", () => {
  const source = readFileSync(resolve(extensionDir, "src/extension.ts"), "utf8");
  const messages = [...source.matchAll(/l10n\.t\(\s*"([^"]+)"/g)].map((m) => m[1]!);
  const bundle: Record<string, string> = readJson("l10n/bundle.l10n.pt-br.json");
  expect(messages.length).toBeGreaterThan(0);
  expect([...new Set(messages)].sort()).toEqual(Object.keys(bundle).sort());
  // No notification or picker may bypass the translation.
  expect(source).not.toMatch(/show\w*Message\(\s*["`]|(?:label|placeHolder):\s*["`]/);
});

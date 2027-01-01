import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createStarterConfig, type LanguageId } from "@the-zone-beautiful/core";

export const EXTENSION_ID = "TZoneDRKN.the-zone-beautiful";

export const V1_FORMATTER_LANGUAGES: readonly LanguageId[] = [
  "javascript",
  "javascriptreact",
  "typescript",
  "typescriptreact",
  "html",
  "css",
  "scss",
  "sass",
  "python",
  "json",
  "jsonc"
];

export type ConfigSectionUpdater = (
  section: string,
  value: unknown,
  isGlobal: boolean
) => Promise<void> | void;

export function mergeScopedSectionValue(
  inspected: { readonly globalValue?: unknown; readonly workspaceValue?: unknown } | undefined,
  value: Record<string, unknown>,
  isGlobal: boolean
): Record<string, unknown> {
  const existing = isGlobal ? inspected?.globalValue : inspected?.workspaceValue;
  const base =
    existing && typeof existing === "object" && !Array.isArray(existing)
      ? (existing as Record<string, unknown>)
      : {};
  return { ...base, ...value };
}

export async function applyDefaultFormatterSettings(
  target: "workspace" | "global",
  updateSection: ConfigSectionUpdater
): Promise<void> {
  const isGlobal = target === "global";
  for (const lang of V1_FORMATTER_LANGUAGES) {
    await updateSection(`[${lang}]`, { "editor.defaultFormatter": EXTENSION_ID }, isGlobal);
  }
}

export async function createWorkspaceConfigFile(
  workspaceRoot: string,
  confirmOverwrite: (existingPath: string) => Promise<boolean>
): Promise<{ readonly written: boolean; readonly path: string }> {
  const targetJson = join(workspaceRoot, ".tzonebeautiful.json");
  const targetJsonc = join(workspaceRoot, ".tzonebeautiful.jsonc");
  const existing = existsSync(targetJson)
    ? targetJson
    : existsSync(targetJsonc)
      ? targetJsonc
      : undefined;

  if (existing !== undefined) {
    const confirmed = await confirmOverwrite(existing);
    if (!confirmed) {
      return { written: false, path: existing };
    }
  }

  const targetPath = existing ?? targetJson;
  const content = `${JSON.stringify(createStarterConfig(), null, 4)}\n`;
  writeFileSync(targetPath, content, "utf8");
  return { written: true, path: targetPath };
}

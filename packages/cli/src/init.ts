import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createStarterConfig } from "@the-zone-beautiful/core";

export const STARTER_CONFIG_JSON = `${JSON.stringify(createStarterConfig(), null, 4)}\n`;

export type WriteStarterConfigResult =
  | { readonly ok: true; readonly path: string }
  | { readonly ok: false; readonly message: string };

export async function writeStarterConfig(
  cwd: string,
  force: boolean
): Promise<WriteStarterConfigResult> {
  const targetJson = join(cwd, ".tzonebeautiful.json");
  const targetJsonc = join(cwd, ".tzonebeautiful.jsonc");

  if (!force) {
    if (existsSync(targetJson)) {
      return {
        ok: false,
        message: `Configuration file already exists at ${targetJson}. Re-run with --force to overwrite.`
      };
    }
    if (existsSync(targetJsonc)) {
      return {
        ok: false,
        message: `Configuration file already exists at ${targetJsonc}. Re-run with --force to overwrite.`
      };
    }
  }

  writeFileSync(targetJson, STARTER_CONFIG_JSON, "utf8");
  return { ok: true, path: targetJson };
}

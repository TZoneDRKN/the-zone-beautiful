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
  const existing = existsSync(targetJson)
    ? targetJson
    : existsSync(targetJsonc)
      ? targetJsonc
      : undefined;

  if (!force && existing !== undefined) {
    return {
      ok: false,
      message: `Configuration file already exists at ${existing}. Re-run with --force to overwrite.`
    };
  }

  const writePath = existing ?? targetJson;
  try {
    writeFileSync(writePath, STARTER_CONFIG_JSON, "utf8");
  } catch (error) {
    return {
      ok: false,
      message: `Unable to write configuration file at ${writePath}: ${(error as Error).message}`
    };
  }
  return { ok: true, path: writePath };
}

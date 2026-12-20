import { createHash } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve } from "node:path";
import type { AutoQuoteHints, ResolvedConfig } from "@the-zone-beautiful/core";

export const DEFAULT_CACHE_FILENAME = ".tzonebeautifulcache";
const CACHE_SCHEMA_VERSION = 1;

export interface FormatCacheEntry {
  readonly contentHash: string;
  readonly configHash: string;
}

interface FormatCacheFile {
  readonly schemaVersion: number;
  readonly cliVersion: string;
  readonly entries: Record<string, FormatCacheEntry>;
}

export function computeSha256(input: string): string {
  return createHash("sha256").update(input, "utf8").digest("hex");
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(",")}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  const pairs: string[] = [];
  for (const key of keys) {
    if (obj[key] !== undefined) {
      pairs.push(`${JSON.stringify(key)}:${stableStringify(obj[key])}`);
    }
  }
  return `{${pairs.join(",")}}`;
}

export function computeConfigHash(
  config: ResolvedConfig,
  autoQuoteHints: AutoQuoteHints | undefined
): string {
  return computeSha256(
    stableStringify({
      config,
      autoQuoteHints: autoQuoteHints ?? null
    })
  );
}

function toCacheKey(filePath: string, cwd: string): string {
  const abs = resolve(filePath);
  const rel = relative(resolve(cwd), abs);
  if (
    rel !== "" &&
    !isAbsolute(rel) &&
    rel !== ".." &&
    !rel.startsWith("../") &&
    !rel.startsWith("..\\")
  ) {
    return rel.replaceAll("\\", "/");
  }
  return abs.replaceAll("\\", "/");
}

function isValidEntry(value: unknown): value is FormatCacheEntry {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const rec = value as Record<string, unknown>;
  return typeof rec["contentHash"] === "string" && typeof rec["configHash"] === "string";
}

export class FormatCache {
  private readonly entries = new Map<string, FormatCacheEntry>();
  private dirty = false;
  private loadedFromDisk = false;

  constructor(
    readonly cachePath: string,
    private readonly cwd: string,
    private readonly cliVersion: string
  ) {}

  async load(): Promise<void> {
    let raw: string;
    try {
      raw = await readFile(this.cachePath, "utf8");
    } catch {
      this.loadedFromDisk = false;
      return;
    }

    try {
      const parsed: unknown = JSON.parse(raw);
      if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
        return;
      }
      const file = parsed as Partial<FormatCacheFile>;
      if (file.schemaVersion !== CACHE_SCHEMA_VERSION || file.cliVersion !== this.cliVersion) {
        this.dirty = true;
        return;
      }
      if (typeof file.entries !== "object" || file.entries === null || Array.isArray(file.entries)) {
        return;
      }
      this.loadedFromDisk = true;
      for (const [key, entry] of Object.entries(file.entries)) {
        if (isValidEntry(entry)) {
          this.entries.set(key, entry);
        }
      }
    } catch {
      // Corrupt cache file: start fresh and overwrite on save.
      this.entries.clear();
      this.dirty = true;
    }
  }

  isCleanHit(filePath: string, contentHash: string, configHash: string): boolean {
    const entry = this.entries.get(toCacheKey(filePath, this.cwd));
    if (!entry) {
      return false;
    }
    return entry.contentHash === contentHash && entry.configHash === configHash;
  }

  markClean(filePath: string, contentHash: string, configHash: string): void {
    const key = toCacheKey(filePath, this.cwd);
    const prev = this.entries.get(key);
    if (prev && prev.contentHash === contentHash && prev.configHash === configHash) {
      return;
    }
    this.entries.set(key, { contentHash, configHash });
    this.dirty = true;
  }

  invalidate(filePath: string): void {
    if (this.entries.delete(toCacheKey(filePath, this.cwd))) {
      this.dirty = true;
    }
  }

  pruneMissing(activeFilePaths: readonly string[]): void {
    const activeKeys = new Set(activeFilePaths.map((p) => toCacheKey(p, this.cwd)));
    for (const key of this.entries.keys()) {
      if (!activeKeys.has(key)) {
        this.entries.delete(key);
        this.dirty = true;
      }
    }
  }

  async save(): Promise<void> {
    if (!this.dirty && this.loadedFromDisk) {
      return;
    }
    const serializedEntries: Record<string, FormatCacheEntry> = {};
    for (const key of [...this.entries.keys()].sort()) {
      serializedEntries[key] = this.entries.get(key)!;
    }
    const payload: FormatCacheFile = {
      schemaVersion: CACHE_SCHEMA_VERSION,
      cliVersion: this.cliVersion,
      entries: serializedEntries
    };
    const json = `${JSON.stringify(payload, null, 2)}\n`;
    const dir = dirname(this.cachePath);
    await mkdir(dir, { recursive: true });
    const tmpPath = `${this.cachePath}.${process.pid}.tmp`;
    try {
      await writeFile(tmpPath, json, "utf8");
      await rename(tmpPath, this.cachePath);
    } catch {
      await rm(tmpPath, { force: true }).catch(() => {});
      await writeFile(this.cachePath, json, "utf8");
    }
    this.dirty = false;
    this.loadedFromDisk = true;
  }
}

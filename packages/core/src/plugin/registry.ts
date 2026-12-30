import { basename, extname } from "node:path";
import type { LanguageId, LanguagePlugin } from "./types.js";

export class FormatterRegistry {
  private readonly byLanguage = new Map<LanguageId, LanguagePlugin>();
  private readonly byExtension = new Map<string, LanguagePlugin>();
  private readonly extensionToLanguage = new Map<string, LanguageId>();
  private readonly initPromises = new WeakMap<LanguagePlugin, Promise<void>>();

  register<TAst>(plugin: LanguagePlugin<TAst>): void {
    const typed = plugin as unknown as LanguagePlugin;
    for (const lang of plugin.languages) {
      this.byLanguage.set(lang, typed);
    }
    for (const [ext, lang] of Object.entries(plugin.extensions)) {
      const normalized = ext.toLowerCase();
      this.byExtension.set(normalized, typed);
      this.extensionToLanguage.set(normalized, lang);
    }
  }

  getByLanguageId(languageId: LanguageId): LanguagePlugin | undefined {
    return this.byLanguage.get(languageId);
  }

  getByExtension(filePath: string): LanguagePlugin | undefined {
    const ext = this.extractExtension(filePath);
    return ext !== undefined ? this.byExtension.get(ext) : undefined;
  }

  inferLanguageId(filePath: string): LanguageId | undefined {
    const ext = this.extractExtension(filePath);
    if (ext === undefined) {
      return undefined;
    }
    const byName = this.byExtension.get(ext)?.languageForPath?.(filePath.replaceAll("\\", "/").toLowerCase());
    return byName ?? this.extensionToLanguage.get(ext);
  }

  getSupportedExtensions(): string[] {
    return Array.from(this.byExtension.keys());
  }

  async ensureInitialized(plugin: LanguagePlugin): Promise<void> {
    if (!plugin.init) {
      return;
    }
    let promise = this.initPromises.get(plugin);
    if (!promise) {
      promise = plugin.init().catch((err) => {
        this.initPromises.delete(plugin);
        throw err;
      });
      this.initPromises.set(plugin, promise);
    }
    await promise;
  }

  private extractExtension(filePath: string): string | undefined {
    const name = basename(filePath).toLowerCase();
    for (const dtsExt of [".d.ts", ".d.mts", ".d.cts"]) {
      if (name.endsWith(dtsExt)) {
        return dtsExt;
      }
    }
    const ext = extname(name);
    return ext.length > 0 ? ext : undefined;
  }
}

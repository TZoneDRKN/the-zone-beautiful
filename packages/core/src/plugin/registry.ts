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
    for (const ext of plugin.extensions) {
      const normalized = ext.toLowerCase();
      this.byExtension.set(normalized, typed);
      if (plugin.languages.length === 1) {
        this.extensionToLanguage.set(normalized, plugin.languages[0]!);
      }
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
    if (ext === ".json" && this.isKnownJsoncPath(filePath)) {
      return "jsonc";
    }
    const direct = this.extensionToLanguage.get(ext);
    if (direct !== undefined) {
      return direct;
    }
    switch (ext) {
      case ".js":
      case ".mjs":
      case ".cjs":
        return "javascript";
      case ".jsx":
        return "javascriptreact";
      case ".ts":
      case ".mts":
      case ".cts":
      case ".d.ts":
      case ".d.mts":
      case ".d.cts":
        return "typescript";
      case ".tsx":
        return "typescriptreact";
      case ".html":
      case ".htm":
        return "html";
      case ".css":
        return "css";
      case ".scss":
        return "scss";
      case ".json":
        return "json";
      case ".jsonc":
        return "jsonc";
      default:
        return undefined;
    }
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

  private isKnownJsoncPath(filePath: string): boolean {
    const normalized = filePath.replaceAll("\\", "/").toLowerCase();
    const name = basename(normalized);
    if (
      name === "tsconfig.json" ||
      name === "jsconfig.json" ||
      /^tsconfig\.[^/]+\.json$/.test(name) ||
      /^jsconfig\.[^/]+\.json$/.test(name) ||
      name === ".tzonebeautiful.json" ||
      name === ".prettierrc.json" ||
      name === ".eslintrc.json" ||
      name === "devcontainer.json" ||
      name === ".devcontainer.json"
    ) {
      return true;
    }
    return normalized.includes("/.vscode/") && name.endsWith(".json");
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

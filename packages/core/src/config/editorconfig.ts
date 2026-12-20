import { access, readFile, stat } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import picomatch from "picomatch";
import type { ConfigOverrideOptions } from "./types.js";

interface EditorConfigSection {
  readonly pattern: string;
  readonly properties: Record<string, string>;
}

interface ParsedEditorConfig {
  readonly root: boolean;
  readonly sections: readonly EditorConfigSection[];
}

interface CachedEditorConfig {
  readonly mtimeMs: number;
  readonly parsed: ParsedEditorConfig;
}

function toPosixPath(p: string): string {
  return p.replaceAll("\\", "/");
}

function isWithinOrEqual(dir: string, root: string): boolean {
  const rel = relative(resolve(root), resolve(dir));
  return (
    rel === "" ||
    (!isAbsolute(rel) && rel !== ".." && !rel.startsWith("../") && !rel.startsWith("..\\"))
  );
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

export function parseEditorConfigText(text: string): ParsedEditorConfig {
  const cleaned = text.replace(/^\uFEFF/, "");
  const lines = cleaned.split(/\r?\n/);
  let root = false;
  const sections: EditorConfigSection[] = [];
  let current: { pattern: string; properties: Record<string, string> } | undefined;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (trimmed.length === 0 || trimmed.startsWith("#") || trimmed.startsWith(";")) {
      continue;
    }

    if (trimmed.startsWith("[") && trimmed.endsWith("]") && trimmed.length >= 2) {
      const pattern = trimmed.slice(1, -1).trim();
      if (pattern.length > 0) {
        current = { pattern, properties: {} };
        sections.push(current);
      }
      continue;
    }

    const eqIdx = trimmed.indexOf("=");
    if (eqIdx === -1) {
      continue;
    }
    const key = trimmed.slice(0, eqIdx).trim().toLowerCase();
    const value = trimmed.slice(eqIdx + 1).trim().toLowerCase();
    if (key.length === 0) {
      continue;
    }

    if (!current) {
      if (key === "root" && value === "true") {
        root = true;
      }
      continue;
    }

    current.properties[key] = value;
  }

  return { root, sections };
}

function matchEditorConfigPattern(pattern: string, relPath: string): boolean {
  const posixRel = toPosixPath(relPath);
  const posixPattern = toPosixPath(pattern);

  // Per EditorConfig spec: patterns without "/" match the filename at any depth;
  // patterns containing "/" match relative to the directory containing .editorconfig.
  const hasSlash = posixPattern.includes("/");
  const normalizedPattern = posixPattern.startsWith("/") ? posixPattern.slice(1) : posixPattern;
  const target = hasSlash ? posixRel : basename(posixRel);

  try {
    const matcher = picomatch(normalizedPattern, {
      dot: true,
      matchBase: false
    });
    return matcher(target);
  } catch {
    return false;
  }
}

function parseIntStrict(raw: string): number | undefined {
  if (!/^\d+$/.test(raw)) {
    return undefined;
  }
  const n = Number.parseInt(raw, 10);
  return Number.isSafeInteger(n) ? n : undefined;
}

export function mapEditorConfigProperties(
  props: Readonly<Record<string, string>>
): ConfigOverrideOptions {
  const out: ConfigOverrideOptions = {};

  const indentStyle = props["indent_style"];
  if (indentStyle === "tab") {
    out.useTabs = true;
  } else if (indentStyle === "space") {
    out.useTabs = false;
  }

  const indentSizeRaw = props["indent_size"];
  const tabWidthRaw = props["tab_width"];
  const indentSizeInt = indentSizeRaw !== undefined ? parseIntStrict(indentSizeRaw) : undefined;
  const tabWidthInt = tabWidthRaw !== undefined ? parseIntStrict(tabWidthRaw) : undefined;

  if (indentSizeInt !== undefined && indentSizeInt >= 1 && indentSizeInt <= 16) {
    out.tabWidth = indentSizeInt;
  } else if (
    (indentSizeRaw === undefined || indentSizeRaw === "tab") &&
    tabWidthInt !== undefined &&
    tabWidthInt >= 1 &&
    tabWidthInt <= 16
  ) {
    out.tabWidth = tabWidthInt;
  }

  const eol = props["end_of_line"];
  if (eol === "lf" || eol === "crlf") {
    out.endOfLine = eol;
  }

  const maxLineRaw = props["max_line_length"];
  if (maxLineRaw !== undefined && maxLineRaw !== "off") {
    const maxLine = parseIntStrict(maxLineRaw);
    if (maxLine !== undefined && maxLine >= 40 && maxLine <= 300) {
      out.printWidth = maxLine;
    }
  }

  const trim = props["trim_trailing_whitespace"];
  if (trim === "true") {
    out.trimTrailingWhitespace = true;
  } else if (trim === "false") {
    out.trimTrailingWhitespace = false;
  }

  const finalNl = props["insert_final_newline"];
  if (finalNl === "true") {
    out.insertFinalNewline = true;
  } else if (finalNl === "false") {
    out.insertFinalNewline = false;
  }

  return out;
}

export class EditorConfigResolver {
  private readonly cache = new Map<string, CachedEditorConfig>();

  invalidateCache(filePath?: string): void {
    if (filePath === undefined) {
      this.cache.clear();
      return;
    }
    this.cache.delete(resolve(filePath));
  }

  private async loadFile(ecPath: string): Promise<ParsedEditorConfig | undefined> {
    const absPath = resolve(ecPath);
    let stats;
    try {
      stats = await stat(absPath);
    } catch {
      return undefined;
    }

    const cached = this.cache.get(absPath);
    if (cached && cached.mtimeMs === stats.mtimeMs) {
      return cached.parsed;
    }

    try {
      const text = await readFile(absPath, "utf8");
      const parsed = parseEditorConfigText(text);
      this.cache.set(absPath, { mtimeMs: stats.mtimeMs, parsed });
      return parsed;
    } catch {
      return undefined;
    }
  }

  async resolve(
    filePath: string,
    workspaceRoot?: string
  ): Promise<{ readonly options: ConfigOverrideOptions; readonly found: boolean; readonly configFilePath?: string }> {
    const absFile = resolve(filePath);
    const boundary = workspaceRoot !== undefined ? resolve(workspaceRoot) : undefined;
    const collected: Array<{ path: string; dir: string; parsed: ParsedEditorConfig }> = [];

    let current = dirname(absFile);
    while (true) {
      if (boundary !== undefined && !isWithinOrEqual(current, boundary)) {
        break;
      }
      const candidate = join(current, ".editorconfig");
      if (await fileExists(candidate)) {
        const parsed = await this.loadFile(candidate);
        if (parsed) {
          collected.push({ path: candidate, dir: current, parsed });
          if (parsed.root) {
            break;
          }
        }
      }
      if (boundary !== undefined && current === boundary) {
        break;
      }
      const parent = dirname(current);
      if (parent === current) {
        break;
      }
      current = parent;
    }

    if (collected.length === 0) {
      return { options: {}, found: false };
    }

    // Apply from root-most file down to the nearest directory.
    collected.reverse();
    const mergedProps: Record<string, string> = {};
    let matchedPath: string | undefined;

    for (const entry of collected) {
      const rel = relative(entry.dir, absFile);
      for (const section of entry.parsed.sections) {
        if (matchEditorConfigPattern(section.pattern, rel)) {
          Object.assign(mergedProps, section.properties);
          matchedPath = entry.path;
        }
      }
    }

    const mapped = mapEditorConfigProperties(mergedProps);
    const hasKeys = Object.keys(mapped).length > 0;
    return {
      options: mapped,
      found: hasKeys,
      ...(hasKeys && matchedPath !== undefined ? { configFilePath: matchedPath } : {})
    };
  }
}

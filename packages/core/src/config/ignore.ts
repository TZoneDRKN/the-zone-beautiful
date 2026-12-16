import { readFile, stat } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import ignoreModule, { type Ignore } from "ignore";

const createIgnore =
  (ignoreModule as unknown as { default?: (opts?: unknown) => Ignore }).default ??
  (ignoreModule as unknown as (opts?: unknown) => Ignore);

interface CachedIgnoreFile {
  readonly mtimeMs: number;
  readonly matcher: Ignore;
  readonly baseDir: string;
}

export interface IsIgnoredOptions {
  readonly workspaceRoot?: string | undefined;
  readonly explicitIgnorePath?: string | undefined;
  readonly includeGitIgnore?: boolean | undefined;
}

function toPosixPath(p: string): string {
  return p.replaceAll("\\", "/");
}

function isWithinOrEqual(dir: string, root: string): boolean {
  const rel = relative(resolve(root), resolve(dir));
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

function collectAncestorDirs(startDir: string, workspaceRoot?: string): string[] {
  const dirs: string[] = [];
  let current = resolve(startDir);
  const boundary = workspaceRoot !== undefined ? resolve(workspaceRoot) : undefined;

  while (true) {
    if (boundary !== undefined && !isWithinOrEqual(current, boundary)) {
      break;
    }
    dirs.push(current);
    if (boundary !== undefined && current === boundary) {
      break;
    }
    const parent = dirname(current);
    if (parent === current) {
      break;
    }
    current = parent;
  }

  // Return top-down order (root first, leaf last)
  return dirs.reverse();
}

export class IgnoreResolver {
  private readonly cache = new Map<string, CachedIgnoreFile>();

  invalidateCache(filePath?: string): void {
    if (filePath === undefined) {
      this.cache.clear();
      return;
    }
    this.cache.delete(resolve(filePath));
  }

  private async getMatcher(ignoreFilePath: string, baseDir: string): Promise<CachedIgnoreFile | undefined> {
    const absPath = resolve(ignoreFilePath);
    let stats: Awaited<ReturnType<typeof stat>>;
    try {
      stats = await stat(absPath);
    } catch {
      return undefined;
    }
    const cached = this.cache.get(absPath);
    if (cached && cached.mtimeMs === stats.mtimeMs && cached.baseDir === baseDir) {
      return cached;
    }
    const contents = await readFile(absPath, "utf8");
    const matcher = createIgnore().add(contents);
    const entry: CachedIgnoreFile = { mtimeMs: stats.mtimeMs, matcher, baseDir };
    this.cache.set(absPath, entry);
    return entry;
  }

  async isIgnored(filePath: string, opts?: IsIgnoredOptions): Promise<boolean> {
    const absTarget = resolve(filePath);
    const targetDir = dirname(absTarget);

    if (opts?.explicitIgnorePath !== undefined && opts.explicitIgnorePath.length > 0) {
      const explicitAbs = resolve(opts.explicitIgnorePath);
      const baseDir = opts.workspaceRoot !== undefined ? resolve(opts.workspaceRoot) : dirname(explicitAbs);
      const entry = await this.getMatcher(explicitAbs, baseDir);
      if (entry) {
        const rel = toPosixPath(relative(baseDir, absTarget));
        if (rel.length > 0 && !rel.startsWith("..") && entry.matcher.ignores(rel)) {
          return true;
        }
      }
    }

    const dirs = collectAncestorDirs(targetDir, opts?.workspaceRoot);
    const filenames = opts?.includeGitIgnore ? [".gitignore", ".tzonebeautifulignore"] : [".tzonebeautifulignore"];

    for (const dir of dirs) {
      const rel = toPosixPath(relative(dir, absTarget));
      if (rel.length === 0 || rel.startsWith("..")) {
        continue;
      }
      for (const name of filenames) {
        const entry = await this.getMatcher(join(dir, name), dir);
        if (entry && entry.matcher.ignores(rel)) {
          return true;
        }
      }
    }

    return false;
  }
}

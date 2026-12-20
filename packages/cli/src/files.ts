import { existsSync, statSync } from "node:fs";
import { isAbsolute, relative, resolve } from "node:path";
import fg from "fast-glob";
import type { FormatterRegistry, IgnoreResolver } from "@the-zone-beautiful/core";

export interface DiscoverTargetFilesResult {
  readonly files: string[];
  readonly unsupportedExplicit: string[];
  /** Literal (non-glob) patterns that do not exist on disk. */
  readonly missing: string[];
}

function toPosixPattern(pattern: string): string {
  return pattern.replaceAll("\\", "/");
}

function isWithinOrEqual(target: string, root: string): boolean {
  const rel = relative(resolve(root), resolve(target));
  return (
    rel === "" ||
    (!isAbsolute(rel) && rel !== ".." && !rel.startsWith("../") && !rel.startsWith("..\\"))
  );
}

export async function discoverTargetFiles(
  patterns: readonly string[],
  cwd: string,
  registry: FormatterRegistry,
  ignoreResolver: IgnoreResolver
): Promise<DiscoverTargetFilesResult> {
  const candidateFiles = new Set<string>();
  const unsupportedExplicit: string[] = [];
  const missing: string[] = [];

  for (const rawPattern of patterns) {
    const posixPattern = toPosixPattern(rawPattern);
    const absCandidate = resolve(cwd, rawPattern);

    if (existsSync(absCandidate)) {
      const stat = statSync(absCandidate);
      if (stat.isFile()) {
        if (registry.inferLanguageId(absCandidate) === undefined) {
          unsupportedExplicit.push(absCandidate);
        } else {
          candidateFiles.add(absCandidate);
        }
        continue;
      }

      if (stat.isDirectory()) {
        const matches = await fg("**/*", {
          cwd: absCandidate,
          onlyFiles: true,
          absolute: true,
          dot: false,
          ignore: ["**/node_modules/**", "**/.git/**", "**/dist/**"]
        });
        for (const match of matches) {
          const normalized = resolve(match);
          if (registry.inferLanguageId(normalized) !== undefined) {
            candidateFiles.add(normalized);
          }
        }
        continue;
      }
    }

    if (!fg.isDynamicPattern(posixPattern)) {
      missing.push(rawPattern);
      continue;
    }

    const matches = await fg(posixPattern, {
      cwd,
      onlyFiles: true,
      absolute: true,
      dot: false,
      ignore: ["**/node_modules/**", "**/.git/**", "**/dist/**"]
    });
    for (const match of matches) {
      const normalized = resolve(match);
      if (registry.inferLanguageId(normalized) !== undefined) {
        candidateFiles.add(normalized);
      }
    }
  }

  const kept: string[] = [];
  for (const file of [...candidateFiles].sort()) {
    const ignored = await ignoreResolver.isIgnored(file, {
      workspaceRoot: isWithinOrEqual(file, cwd) ? cwd : undefined,
      includeGitIgnore: true
    });
    if (!ignored) {
      kept.push(file);
    }
  }

  return {
    files: kept,
    unsupportedExplicit: [...new Set(unsupportedExplicit)].sort(),
    missing: [...new Set(missing)]
  };
}

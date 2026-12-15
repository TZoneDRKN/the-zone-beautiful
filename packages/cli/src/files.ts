import { existsSync, statSync } from "node:fs";
import { resolve } from "node:path";
import fg from "fast-glob";
import type { FormatterRegistry, IgnoreResolver } from "@the-zone-beautiful/core";

export interface DiscoverTargetFilesResult {
  readonly files: string[];
  readonly unsupportedExplicit: string[];
}

function toPosixPattern(pattern: string): string {
  return pattern.replaceAll("\\", "/");
}

function isGlobPattern(pattern: string): boolean {
  return /[*?{}\[\]!()]/.test(pattern);
}

export async function discoverTargetFiles(
  patterns: readonly string[],
  cwd: string,
  registry: FormatterRegistry,
  ignoreResolver: IgnoreResolver
): Promise<DiscoverTargetFilesResult> {
  const candidateFiles = new Set<string>();
  const unsupportedExplicit: string[] = [];

  for (const rawPattern of patterns) {
    const posixPattern = toPosixPattern(rawPattern);
    const absCandidate = resolve(cwd, rawPattern);

    if (!isGlobPattern(posixPattern) && existsSync(absCandidate)) {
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
        const dirGlob = `${toPosixPattern(absCandidate)}/**/*`;
        const matches = await fg(dirGlob, {
          onlyFiles: true,
          absolute: true,
          dot: false,
          ignore: ["**/node_modules/**", "**/.git/**"]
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

    const matches = await fg(posixPattern, {
      cwd,
      onlyFiles: true,
      absolute: true,
      dot: false,
      ignore: ["**/node_modules/**", "**/.git/**"]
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
      workspaceRoot: cwd,
      includeGitIgnore: true
    });
    if (!ignored) {
      kept.push(file);
    }
  }

  return {
    files: kept,
    unsupportedExplicit: [...new Set(unsupportedExplicit)].sort()
  };
}

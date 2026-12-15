import { diffArrays } from "diff";

export interface LineEdit {
  readonly startLine: number; // 0-based
  readonly startChar: number; // 0-based UTF-16 code unit offset
  readonly endLine: number;
  readonly endChar: number;
  readonly newText: string;
}

interface LineRecord {
  readonly startOffset: number;
  readonly contentLength: number;
  readonly eol: string;
  readonly fullToken: string;
}

function scanLines(text: string): LineRecord[] {
  const records: LineRecord[] = [];
  let lineStart = 0;

  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    if (ch === 13 && text.charCodeAt(i + 1) === 10) {
      const contentLength = i - lineStart;
      records.push({
        startOffset: lineStart,
        contentLength,
        eol: "\r\n",
        fullToken: text.slice(lineStart, i + 2)
      });
      i++;
      lineStart = i + 1;
    } else if (ch === 10) {
      const contentLength = i - lineStart;
      records.push({
        startOffset: lineStart,
        contentLength,
        eol: "\n",
        fullToken: text.slice(lineStart, i + 1)
      });
      lineStart = i + 1;
    }
  }

  // Final trailing segment (exists even when text ends with EOL as empty line, or when non-EOL text remains)
  records.push({
    startOffset: lineStart,
    contentLength: text.length - lineStart,
    eol: "",
    fullToken: text.slice(lineStart)
  });

  return records;
}

function toDiffTokens(records: readonly LineRecord[]): string[] {
  // Omit the synthetic empty trailing line when the previous record ended with an EOL
  if (records.length > 1 && records[records.length - 1]!.fullToken === "" && records[records.length - 2]!.eol !== "") {
    return records.slice(0, -1).map((r) => r.fullToken);
  }
  if (records.length === 1 && records[0]!.fullToken === "") {
    return [];
  }
  return records.map((r) => r.fullToken);
}

function splitEol(token: string): { content: string; eol: string } {
  if (token.endsWith("\r\n")) {
    return { content: token.slice(0, -2), eol: "\r\n" };
  }
  if (token.endsWith("\n")) {
    return { content: token.slice(0, -1), eol: "\n" };
  }
  return { content: token, eol: "" };
}

/** Computes minimal VS Code-compatible line-granular edits transforming original into formatted. */
export function computeLineEdits(original: string, formatted: string): LineEdit[] {
  if (original === formatted) {
    return [];
  }

  const origRecords = scanLines(original);
  const origTokens = toDiffTokens(origRecords);
  const fmtTokens = toDiffTokens(scanLines(formatted));

  const hunks = diffArrays(origTokens, fmtTokens);
  const edits: LineEdit[] = [];

  let origIdx = 0;
  let i = 0;

  while (i < hunks.length) {
    const hunk = hunks[i]!;
    if (!hunk.added && !hunk.removed) {
      origIdx += hunk.value.length;
      i++;
      continue;
    }

    let removedCount = 0;
    const removedTokens: string[] = [];
    const addedTokens: string[] = [];

    while (i < hunks.length && (hunks[i]!.added || hunks[i]!.removed)) {
      const cur = hunks[i]!;
      if (cur.removed) {
        removedCount += cur.value.length;
        removedTokens.push(...cur.value);
      } else if (cur.added) {
        addedTokens.push(...cur.value);
      }
      i++;
    }

    const startLine = origIdx;
    let startChar = 0;
    let endLine: number;
    let endChar: number;
    let newText = addedTokens.join("");

    if (removedCount > 0) {
      const lastRemovedIdx = origIdx + removedCount - 1;
      const lastRec = origRecords[lastRemovedIdx]!;
      const lastAdded = addedTokens.length > 0 ? addedTokens[addedTokens.length - 1]! : undefined;

      if (lastAdded !== undefined && lastRec.eol.length > 0 && lastAdded.endsWith(lastRec.eol)) {
        // Keep edit confined to the content end of the last replaced line
        endLine = lastRemovedIdx;
        endChar = lastRec.contentLength;
        newText = newText.slice(0, newText.length - lastRec.eol.length);
      } else if (lastRemovedIdx + 1 < origRecords.length) {
        endLine = lastRemovedIdx + 1;
        endChar = 0;
      } else {
        endLine = lastRemovedIdx;
        endChar = lastRec.contentLength;
      }
    } else {
      // Pure insertion at origIdx
      if (origIdx < origRecords.length && origIdx > 0 && origRecords[origIdx - 1]!.eol === "") {
        // Appending after an EOF line that lacked an EOL
        const prevRec = origRecords[origIdx - 1]!;
        const startLineAdj = origIdx - 1;
        edits.push({
          startLine: startLineAdj,
          startChar: prevRec.contentLength,
          endLine: startLineAdj,
          endChar: prevRec.contentLength,
          newText
        });
        continue;
      }
      if (origIdx < origRecords.length) {
        endLine = origIdx;
        endChar = 0;
      } else {
        const lastIdx = origRecords.length - 1;
        const lastRec = origRecords[lastIdx]!;
        const prefixEol = lastRec.eol;
        edits.push({
          startLine: lastIdx,
          startChar: lastRec.contentLength,
          endLine: lastIdx,
          endChar: lastRec.contentLength,
          newText: prefixEol.length > 0 ? newText : newText
        });
        continue;
      }
    }

    // Clamp pure EOF deletion safely if startLine > 0 and endLine === last empty record
    if (removedCount > 0 && addedTokens.length === 0 && startLine > 0 && endLine === origRecords.length - 1 && origRecords[endLine]!.fullToken === "") {
      const prevRec = origRecords[startLine - 1]!;
      const prevParts = splitEol(prevRec.fullToken);
      if (prevParts.eol.length > 0 && prevRec.startOffset >= 0) {
        edits.push({
          startLine: startLine - 1,
          startChar: prevRec.contentLength,
          endLine,
          endChar,
          newText: ""
        });
        origIdx += removedCount;
        continue;
      }
    }

    edits.push({
      startLine,
      startChar,
      endLine,
      endChar,
      newText
    });

    origIdx += removedCount;
  }

  return edits;
}

function positionToOffset(records: readonly LineRecord[], line: number, char: number): number {
  const clampedLine = Math.max(0, Math.min(line, records.length - 1));
  const rec = records[clampedLine]!;
  return rec.startOffset + Math.min(char, rec.contentLength);
}

/** Applies VS Code-style LineEdits to original text for round-trip verification. */
export function applyLineEdits(original: string, edits: readonly LineEdit[]): string {
  if (edits.length === 0) {
    return original;
  }
  const records = scanLines(original);
  const resolved = edits
    .map((e) => ({
      start: positionToOffset(records, e.startLine, e.startChar),
      end: positionToOffset(records, e.endLine, e.endChar),
      newText: e.newText
    }))
    .sort((a, b) => b.start - a.start || b.end - a.end);

  let out = original;
  for (const edit of resolved) {
    out = out.slice(0, edit.start) + edit.newText + out.slice(edit.end);
  }
  return out;
}

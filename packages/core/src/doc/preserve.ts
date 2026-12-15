import { group, hardline, softline } from "./builders.js";
import type { Doc, GroupDoc, LineBreakMode } from "./types.js";

/** Returns true if source contains CR or LF between [startOffset, endOffset). */
export function hasLineBreakBetween(
  source: string,
  startOffset: number,
  endOffset: number
): boolean {
  if (startOffset < 0 || endOffset <= startOffset || endOffset > source.length) {
    return false;
  }
  const lf = source.indexOf("\n", startOffset);
  if (lf !== -1 && lf < endOffset) {
    return true;
  }
  const cr = source.indexOf("\r", startOffset);
  return cr !== -1 && cr < endOffset;
}

/** Emits a hardline when source breaks should be preserved or expanded, else fallbackDoc. */
export function preserveBreak(
  mode: LineBreakMode,
  hasSourceBreak: boolean,
  fallbackDoc: Doc = softline
): Doc {
  if (mode === "expand") {
    return hardline;
  }
  if (mode === "preserve" && hasSourceBreak) {
    return hardline;
  }
  return fallbackDoc;
}

/** Creates a Doc group whose shouldBreak honors preserve/collapse/expand rules. */
export function preserveGroup(
  mode: LineBreakMode,
  hasSourceBreak: boolean,
  contents: Doc,
  opts?: { id?: symbol | undefined }
): GroupDoc {
  const shouldBreak = mode === "expand" || (mode === "preserve" && hasSourceBreak);
  return group(contents, {
    shouldBreak,
    ...(opts?.id !== undefined ? { id: opts.id } : {})
  });
}

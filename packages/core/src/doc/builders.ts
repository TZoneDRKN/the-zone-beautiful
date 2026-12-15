import type {
  AlignDoc,
  BreakParentDoc,
  DedentDoc,
  Doc,
  FillDoc,
  GroupDoc,
  IfBreakDoc,
  IndentDoc,
  LineDoc,
  LineSuffixBoundaryDoc,
  LineSuffixDoc,
  TrimDoc,
  VerbatimDoc
} from "./types.js";

export const line: LineDoc = { type: "line" };
export const softline: LineDoc = { type: "line", soft: true };
export const breakParent: BreakParentDoc = { type: "break-parent" };
export const hardline: Doc = [{ type: "line", hard: true }, breakParent];
export const literalline: Doc = [{ type: "line", hard: true, literal: true }, breakParent];
export const lineSuffixBoundary: LineSuffixBoundaryDoc = { type: "line-suffix-boundary" };
export const trim: TrimDoc = { type: "trim" };

function flattenInto(parts: readonly Doc[], out: Doc[]): void {
  for (const part of parts) {
    if (Array.isArray(part)) {
      flattenInto(part, out);
      continue;
    }
    if (typeof part === "string") {
      if (part.length === 0) {
        continue;
      }
      const prev = out[out.length - 1];
      if (typeof prev === "string") {
        out[out.length - 1] = prev + part;
      } else {
        out.push(part);
      }
      continue;
    }
    out.push(part as Doc);
  }
}

/** Flattens nested Doc arrays and merges adjacent string literals. */
export function concat(parts: readonly Doc[]): Doc[] {
  const out: Doc[] = [];
  flattenInto(parts, out);
  return out;
}

export function group(
  contents: Doc,
  opts?: {
    shouldBreak?: boolean | undefined;
    id?: symbol | undefined;
    expandedStates?: readonly Doc[] | undefined;
  }
): GroupDoc {
  return {
    type: "group",
    contents,
    shouldBreak: opts?.shouldBreak ?? false,
    ...(opts?.id !== undefined ? { id: opts.id } : {}),
    ...(opts?.expandedStates !== undefined ? { expandedStates: opts.expandedStates } : {})
  };
}

export function indent(contents: Doc): IndentDoc {
  return { type: "indent", contents };
}

export function dedent(contents: Doc): DedentDoc {
  return { type: "dedent", contents };
}

export function align(n: number | string, contents: Doc): AlignDoc {
  return { type: "align", n, contents };
}

export function ifBreak(
  breakContents: Doc,
  flatContents: Doc = "",
  opts?: { groupId?: symbol | undefined }
): IfBreakDoc {
  return {
    type: "if-break",
    breakContents,
    flatContents,
    ...(opts?.groupId !== undefined ? { groupId: opts.groupId } : {})
  };
}

export function lineSuffix(contents: Doc): LineSuffixDoc {
  return { type: "line-suffix", contents };
}

export function fill(parts: readonly Doc[]): FillDoc {
  return { type: "fill", parts };
}

export function verbatim(text: string): VerbatimDoc {
  return { type: "verbatim", text };
}

export function join(separator: Doc, docs: readonly Doc[]): Doc[] {
  const parts: Doc[] = [];
  for (let i = 0; i < docs.length; i++) {
    if (i > 0) {
      parts.push(separator);
    }
    const item = docs[i];
    if (item !== undefined) {
      parts.push(item);
    }
  }
  return concat(parts);
}

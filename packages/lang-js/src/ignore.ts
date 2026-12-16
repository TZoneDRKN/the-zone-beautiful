import type * as t from "@babel/types";
import type { CommentAttachmentMap } from "./comments.js";
import type { AttachedComment } from "./parser.js";

export interface IgnoreSpan {
  readonly startIndex: number;
  readonly endIndex: number;
  readonly startCommentEnd: number;
  readonly endCommentStart: number;
}

export function isIgnoreDirectiveComment(comment: t.Comment): boolean {
  const body = comment.value.trim();
  return body === "tzone-ignore" || body.startsWith("tzone-ignore ");
}

export function isIgnoreStartComment(comment: t.Comment): boolean {
  return comment.value.trim() === "tzone-ignore-start";
}

export function isIgnoreEndComment(comment: t.Comment): boolean {
  return comment.value.trim() === "tzone-ignore-end";
}

export function isNodeIgnored(node: t.Node, attachments: CommentAttachmentMap): boolean {
  const leading = attachments.leading.get(node);
  if (!leading || leading.length === 0) {
    return false;
  }
  return leading.some((c) => isIgnoreDirectiveComment(c));
}

/** Pairs matching tzone-ignore-start / tzone-ignore-end directives across an ordered node list. */
export function collectIgnoreRanges(
  comments: readonly (t.Comment | AttachedComment)[],
  nodes: readonly t.Node[],
  containerBounds?: { readonly start?: number | null | undefined; readonly end?: number | null | undefined }
): IgnoreSpan[] {
  if (nodes.length === 0 || comments.length === 0) {
    return [];
  }

  const firstStart = nodes[0]!.start ?? 0;
  const lastEnd = nodes[nodes.length - 1]!.end ?? 0;
  const boundStart = containerBounds?.start ?? undefined;
  const boundEnd = containerBounds?.end ?? undefined;

  const spans: IgnoreSpan[] = [];
  let activeStartComment: t.Comment | undefined;

  for (const c of comments) {
    const cStart = c.start ?? 0;
    const cEnd = c.end ?? 0;
    if (boundStart !== undefined && boundStart !== null && cStart < boundStart) {
      continue;
    }
    if (boundEnd !== undefined && boundEnd !== null && cEnd > boundEnd) {
      continue;
    }
    // Ignore directives inside nested blocks are handled at that block's own level
    const insideChild = nodes.some((n) => (n.start ?? 0) < cStart && cEnd < (n.end ?? 0));
    if (insideChild) {
      continue;
    }
    if (cEnd < firstStart && !isIgnoreStartComment(c)) {
      continue;
    }
    if (cStart > lastEnd && !isIgnoreEndComment(c)) {
      continue;
    }

    if (isIgnoreStartComment(c) && !activeStartComment) {
      activeStartComment = c;
    } else if (isIgnoreEndComment(c) && activeStartComment) {
      const startPos = activeStartComment.end ?? 0;
      const endPos = cStart;
      let startIndex = -1;
      let endIndex = -1;
      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i]!;
        if ((n.start ?? 0) >= startPos && (n.end ?? 0) <= endPos) {
          if (startIndex === -1) {
            startIndex = i;
          }
          endIndex = i;
        }
      }
      if (startIndex !== -1 && endIndex !== -1) {
        spans.push({
          startIndex,
          endIndex,
          startCommentEnd: startPos,
          endCommentStart: endPos
        });
      }
      activeStartComment = undefined;
    }
  }

  return spans;
}

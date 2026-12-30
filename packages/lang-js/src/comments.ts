import * as t from "@babel/types";
import type { AttachedComment } from "./parser.js";

export interface CommentAttachmentMap {
  readonly leading: WeakMap<t.Node, AttachedComment[]>;
  readonly trailing: WeakMap<t.Node, AttachedComment[]>;
  readonly dangling: WeakMap<t.Node, AttachedComment[]>;
}

interface TokenLike {
  readonly start: number;
  readonly end: number;
  readonly type: { readonly label?: string };
  readonly value?: unknown;
}

const SEPARATOR_LABELS = new Set([",", ";", "?", ":", "=>", "{", "(", "[", "=", "else", "${"]);
const OPENING_DELIM_LABELS = new Set(["{", "(", "[", "${"]);
const CLOSING_DELIM_LABELS = new Set(["}", ")", "]"]);

function getChildNodes(node: t.Node): t.Node[] {
  const keys = t.VISITOR_KEYS[node.type] ?? [];
  const children: t.Node[] = [];

  for (const key of keys) {
    const val = (node as unknown as Record<string, unknown>)[key];
    if (Array.isArray(val)) {
      for (const item of val) {
        if (item && typeof item === "object" && typeof (item as t.Node).type === "string") {
          const child = item as t.Node;
          // A stray `;` between statements is never printed, so it cannot own a comment.
          if (typeof child.start === "number" && typeof child.end === "number" && child.type !== "EmptyStatement") {
            children.push(child);
          }
        }
      }
    } else if (val && typeof val === "object" && typeof (val as t.Node).type === "string") {
      const child = val as t.Node;
      if (typeof child.start === "number" && typeof child.end === "number") {
        children.push(child);
      }
    }
  }

  children.sort((a, b) => (a.start ?? 0) - (b.start ?? 0));
  return children;
}

function getTokensBetween(tokens: readonly TokenLike[], start: number, end: number): TokenLike[] {
  if (end <= start || tokens.length === 0) {
    return [];
  }
  // Binary search first token with token.start >= start
  let lo = 0;
  let hi = tokens.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (tokens[mid]!.start < start) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  const out: TokenLike[] = [];
  for (let i = lo; i < tokens.length; i++) {
    const tok = tokens[i]!;
    if (tok.end > end) {
      break;
    }
    if (tok.start >= start) {
      out.push(tok);
    }
  }
  return out;
}

function pushComment(map: WeakMap<t.Node, AttachedComment[]>, node: t.Node, comment: AttachedComment): void {
  const existing = map.get(node);
  if (existing) {
    existing.push(comment);
  } else {
    map.set(node, [comment]);
  }
}

export class CommentTracker {
  private readonly totalCount: number;
  private readonly printed = new Set<number>();

  constructor(totalCount: number) {
    this.totalCount = totalCount;
  }

  markPrinted(id: number): void {
    if (this.printed.has(id)) {
      throw new Error(`Comment ID ${id} was printed more than once.`);
    }
    this.printed.add(id);
  }

  markRangePrinted(comments: readonly AttachedComment[], start: number, end: number): void {
    for (const c of comments) {
      if (typeof c.start === "number" && typeof c.end === "number" && c.start >= start && c.end <= end) {
        this.markPrinted(c.id);
      }
    }
  }

  hasPrinted(id: number): boolean {
    return this.printed.has(id);
  }

  assertAllPrinted(): number {
    if (this.printed.size !== this.totalCount) {
      throw new Error(
        `Comment integrity mismatch: expected ${this.totalCount} printed comments, got ${this.printed.size}.`
      );
    }
    return this.printed.size;
  }
}

/** Attaches every comment in file.comments to exactly one AST node owner using tokens and positions. */
export function attachCommentsSingleOwner(file: t.File): {
  attachments: CommentAttachmentMap;
  comments: readonly AttachedComment[];
  totalCount: number;
} {
  const rawComments = file.comments ?? [];
  const comments: AttachedComment[] = rawComments.map((c, idx) => ({ ...c, id: idx }));
  const tokens = ((file as unknown as { tokens?: TokenLike[] }).tokens ?? []).filter(
    (tok) => typeof tok.start === "number" && typeof tok.end === "number"
  );

  const attachments: CommentAttachmentMap = {
    leading: new WeakMap(),
    trailing: new WeakMap(),
    dangling: new WeakMap()
  };

  const childCache = new WeakMap<t.Node, t.Node[]>();
  const childrenOf = (node: t.Node): t.Node[] => {
    let cached = childCache.get(node);
    if (!cached) {
      cached = getChildNodes(node);
      childCache.set(node, cached);
    }
    return cached;
  };

  for (const comment of comments) {
    const cStart = comment.start ?? 0;
    const cEnd = comment.end ?? 0;
    const cLine = comment.loc?.start.line ?? 0;

    let enclosing: t.Node = file.program;
    while (true) {
      const children = childrenOf(enclosing);
      let matchedChild: t.Node | undefined;
      for (const child of children) {
        if ((child.start ?? 0) <= cStart && (child.end ?? 0) >= cEnd) {
          matchedChild = child;
          break;
        }
      }
      if (!matchedChild) {
        break;
      }
      enclosing = matchedChild;
    }

    const siblings = childrenOf(enclosing);
    let preceding: t.Node | undefined;
    let following: t.Node | undefined;
    for (const child of siblings) {
      if ((child.end ?? 0) <= cStart) {
        preceding = child;
      } else if ((child.start ?? 0) >= cEnd && !following) {
        following = child;
      }
    }

    const tokensBefore =
      preceding !== undefined ? getTokensBetween(tokens, preceding.end ?? 0, cStart) : [];
    const tokensAfter =
      following !== undefined ? getTokensBetween(tokens, cEnd, following.start ?? 0) : [];

    const isAliasedSpecifier = t.isImportSpecifier(enclosing) || t.isExportSpecifier(enclosing);
    const hasSepBefore = tokensBefore.some((tok) =>
      SEPARATOR_LABELS.has(tok.type.label ?? "") ||
      (isAliasedSpecifier && tok.type.label === "name" && tok.value === "as")
    );
    const hasOpeningBefore = tokensBefore.some((tok) => OPENING_DELIM_LABELS.has(tok.type.label ?? ""));
    const hasClosingBefore = tokensBefore.some((tok) =>
      CLOSING_DELIM_LABELS.has(tok.type.label ?? "")
    );
    const hasClosingAfter = tokensAfter.some((tok) =>
      CLOSING_DELIM_LABELS.has(tok.type.label ?? "")
    );

    const sameLineAsPreceding =
      preceding !== undefined &&
      preceding.loc !== null &&
      preceding.loc !== undefined &&
      preceding.loc.end.line === cLine;

    // "item, // note" keeps the note with the item it follows, for every comma-separated list.
    const afterListComma = comment.type === "CommentLine" &&
      !t.isSequenceExpression(enclosing) &&
      tokensBefore.length === 1 && tokensBefore[0]?.type.label === ",";
    // "a ?? /* @__PURE__ */ new X()": a block comment after a binary operator belongs to the right operand.
    const afterBinaryOperator =
      comment.type === "CommentBlock" &&
      (t.isBinaryExpression(enclosing) || t.isLogicalExpression(enclosing)) &&
      preceding === enclosing.left &&
      following === enclosing.right &&
      tokensBefore.length > 0 &&
      !hasClosingBefore;
    // "obj./* c */prop": a comment after the member dot belongs to the property, so it never hops over the dot.
    const afterMemberDot =
      (t.isMemberExpression(enclosing) || t.isOptionalMemberExpression(enclosing)) &&
      !enclosing.computed &&
      preceding === enclosing.object &&
      following === enclosing.property &&
      tokensBefore.some((tok) => tok.type.label === "." || tok.type.label === "?.");
    if (afterBinaryOperator || afterMemberDot) {
      pushComment(attachments.leading, following!, comment);
    } else if (preceding !== undefined && sameLineAsPreceding && (!hasSepBefore || afterListComma) && !hasClosingBefore) {
      pushComment(attachments.trailing, preceding, comment);
    } else if (following !== undefined && !hasClosingAfter) {
      pushComment(attachments.leading, following, comment);
    } else if (preceding !== undefined && !hasClosingBefore && !hasOpeningBefore) {
      pushComment(attachments.trailing, preceding, comment);
    } else {
      pushComment(attachments.dangling, enclosing, comment);
    }
  }

  return { attachments, comments, totalCount: comments.length };
}

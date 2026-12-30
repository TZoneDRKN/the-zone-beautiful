import * as t from "@babel/types";
import {
  breakParent,
  concat,
  hardline,
  lineSuffix,
  verbatim,
  type Doc,
  type LanguageId,
  type ResolvedConfig
} from "@the-zone-beautiful/core";
import type { CommentAttachmentMap, CommentTracker } from "../comments.js";
import type { AttachedComment } from "../parser.js";
import {
  formatJsStringLiteral,
  type ResolvedJsQuotes,
  type ResolvedSingleOrPreserve
} from "../quotes.js";

export type PrintNodeFn = (node: t.Node, parent?: t.Node, key?: string) => Doc;

export interface JsPrintContext {
  readonly source: string;
  readonly config: ResolvedConfig;
  readonly languageId: LanguageId;
  readonly resolvedQuotes: ResolvedJsQuotes;
  readonly attachments: CommentAttachmentMap;
  readonly comments: readonly AttachedComment[];
  readonly tracker: CommentTracker;
  readonly inForInitializer: boolean;
  readonly printNode: PrintNodeFn;
  readonly printClassMemberCore: (node: t.ClassBody["body"][number], parent: t.ClassBody) => Doc;
  readonly printTsNode: (node: t.Node, parent?: t.Node) => Doc | undefined;
}

export function formatCommentText(comment: AttachedComment): Doc {
  if (comment.type === "CommentLine") {
    return `//${comment.value}`;
  }
  if (comment.value.includes("\n")) {
    return verbatim(`/*${comment.value}*/`);
  }
  return `/*${comment.value}*/`;
}

export function printCommentNode(comment: AttachedComment, ctx: JsPrintContext): Doc {
  ctx.tracker.markPrinted(comment.id);
  return formatCommentText(comment);
}

/** The blank lines written between a comment and what follows it, within `maxBlankLines`. */
export function blankLinesAfter(
  comment: AttachedComment,
  nextStart: number | null | undefined,
  ctx: JsPrintContext
): Doc[] {
  const between = ctx.source.slice(comment.end ?? 0, nextStart ?? 0).split("\n").slice(1, -1);
  const blank = between.filter((text) => text.trim() === "").length;
  return Array<Doc>(Math.min(blank, ctx.config.maxBlankLines)).fill(hardline);
}

export function withComments(
  node: t.Node,
  innerDoc: Doc,
  ctx: JsPrintContext,
  options?: {
    readonly skipLeading?: boolean;
    readonly skipTrailing?: boolean;
    /** Leading comments the caller has already printed. */
    readonly printedLeading?: number;
  }
): Doc {
  const leading = options?.skipLeading
    ? undefined
    : ctx.attachments.leading.get(node)?.slice(options?.printedLeading ?? 0);
  const trailing = options?.skipTrailing ? undefined : ctx.attachments.trailing.get(node);

  if ((!leading || leading.length === 0) && (!trailing || trailing.length === 0)) {
    return innerDoc;
  }

  const parts: Doc[] = [];
  if (leading && leading.length > 0) {
    for (let i = 0; i < leading.length; i++) {
      const c = leading[i]!;
      parts.push(printCommentNode(c, ctx));
      const blankLines = blankLinesAfter(c, leading[i + 1]?.start ?? node.start, ctx);
      if (c.type === "CommentLine") {
        parts.push(hardline, ...blankLines);
      } else {
        const nextStart = i + 1 < leading.length ? (leading[i + 1]!.start ?? 0) : (node.start ?? 0);
        const cEnd = c.end ?? 0;
        const hasNewlineAfter =
          cEnd < nextStart && ctx.source.slice(cEnd, nextStart).includes("\n");
        parts.push(hasNewlineAfter ? [hardline, ...blankLines] : " ");
      }
    }
  }

  parts.push(innerDoc);

  if (trailing && trailing.length > 0) {
    let brokeLine = false;
    for (const c of trailing) {
      const nodeEnd = node.end ?? 0;
      const cStart = c.start ?? 0;
      const onSameLine =
        !brokeLine && cStart >= nodeEnd && !ctx.source.slice(nodeEnd, cStart).includes("\n");
      if (c.type === "CommentLine") {
        parts.push(lineSuffix([onSameLine ? " " : hardline, printCommentNode(c, ctx)]), breakParent);
        brokeLine = true;
      } else {
        if (onSameLine) {
          parts.push(" ", printCommentNode(c, ctx));
        } else {
          parts.push(hardline, printCommentNode(c, ctx));
          brokeLine = true;
        }
      }
    }
  }

  return concat(parts);
}

export function printDanglingComments(
  node: t.Node,
  ctx: JsPrintContext,
  options?: { readonly inline?: boolean }
): Doc[] {
  const dangling = ctx.attachments.dangling.get(node);
  if (!dangling || dangling.length === 0) {
    return [];
  }
  const out: Doc[] = [];
  for (let i = 0; i < dangling.length; i++) {
    const c = dangling[i]!;
    out.push(printCommentNode(c, ctx));
    if (i < dangling.length - 1) {
      out.push(options?.inline && c.type === "CommentBlock" ? " " : hardline);
    }
  }
  return out;
}

export function formatStringLiteral(
  raw: string | undefined,
  value: string,
  quoteMode: ResolvedSingleOrPreserve
): string {
  return formatJsStringLiteral(raw, value, quoteMode);
}

/** Separators and comments, then the `(` or `<` that opens a call signature. */
const CALL_SIGNATURE_AHEAD = /(?:[\s;,]|\/\/[^\n]*\n|\/\*[\s\S]*?\*\/)*[(<]/y;

export function statementNeedsSemicolon(
  node: t.Statement | t.ClassProperty | t.ClassPrivateProperty | t.ClassAccessorProperty | t.TSDeclareMethod | t.TSPropertySignature | t.TSMethodSignature | t.TSIndexSignature | t.TSCallSignatureDeclaration | t.TSConstructSignatureDeclaration,
  ctx: JsPrintContext
): boolean {
  const mode = ctx.config.semicolons;
  // Without its `;`, a bare `get`, `set` or `static` member would claim the one below it.
  if (
    (node.type === "ClassProperty" || node.type === "TSPropertySignature") &&
    !node.computed &&
    node.key.type === "Identifier" &&
    /^(get|set|static)$/.test(node.key.name) &&
    !("value" in node && node.value) &&
    !node.typeAnnotation
  ) {
    return true;
  }
  // TypeScript reads `global` above a block as a global augmentation.
  if (node.type === "ExpressionStatement" && node.expression.type === "Identifier" && node.expression.name === "global") {
    return true;
  }
  // Likewise `a` above `(): void` would read as the method `a(): void`.
  if (node.type === "TSPropertySignature" && !node.typeAnnotation) {
    CALL_SIGNATURE_AHEAD.lastIndex = node.end ?? 0;
    if (CALL_SIGNATURE_AHEAD.test(ctx.source)) {
      return true;
    }
  }
  if (mode === "insert") {
    return true;
  }
  if (mode === "remove") {
    return false;
  }
  // preserve
  if (typeof node.start === "number" && typeof node.end === "number" && node.end > node.start) {
    return ctx.source.slice(node.start, node.end).trimEnd().endsWith(";");
  }
  return true;
}

export function extractFirstDocChar(doc: Doc): string | undefined {
  const stack: Doc[] = [doc];
  while (stack.length > 0) {
    const item = stack.pop()!;
    if (typeof item === "string") {
      const trimmed = item.trimStart();
      if (trimmed.length > 0) {
        return trimmed[0];
      }
      continue;
    }
    if (Array.isArray(item)) {
      for (let i = item.length - 1; i >= 0; i--) {
        if (item[i] !== undefined) {
          stack.push(item[i]!);
        }
      }
      continue;
    }
    const obj = item as Exclude<Doc, string | readonly Doc[]>;
    switch (obj.type) {
      case "group":
      case "indent":
      case "dedent":
      case "align":
        stack.push(obj.contents);
        break;
      case "if-break":
        stack.push(obj.flatContents);
        break;
      case "verbatim": {
        const trimmed = obj.text.trimStart();
        if (trimmed.length > 0) {
          return trimmed[0];
        }
        break;
      }
      default:
        break;
    }
  }
  return undefined;
}

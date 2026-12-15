import * as t from "@babel/types";
import {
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

export type PrintNodeFn = (node: t.Node, parent?: t.Node, key?: string) => Doc;

export interface JsPrintContext {
  readonly source: string;
  readonly config: ResolvedConfig;
  readonly languageId: LanguageId;
  readonly attachments: CommentAttachmentMap;
  readonly comments: readonly AttachedComment[];
  readonly tracker: CommentTracker;
  readonly printNode: PrintNodeFn;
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

export function withComments(
  node: t.Node,
  innerDoc: Doc,
  ctx: JsPrintContext,
  options?: { readonly skipTrailing?: boolean }
): Doc {
  const leading = ctx.attachments.leading.get(node);
  const trailing = options?.skipTrailing ? undefined : ctx.attachments.trailing.get(node);

  if ((!leading || leading.length === 0) && (!trailing || trailing.length === 0)) {
    return innerDoc;
  }

  const parts: Doc[] = [];
  if (leading && leading.length > 0) {
    for (let i = 0; i < leading.length; i++) {
      const c = leading[i]!;
      parts.push(printCommentNode(c, ctx));
      if (c.type === "CommentLine") {
        parts.push(hardline);
      } else {
        const nextStart = i + 1 < leading.length ? (leading[i + 1]!.start ?? 0) : (node.start ?? 0);
        const cEnd = c.end ?? 0;
        const hasNewlineAfter =
          cEnd < nextStart && ctx.source.slice(cEnd, nextStart).includes("\n");
        parts.push(hasNewlineAfter ? hardline : " ");
      }
    }
  }

  parts.push(innerDoc);

  if (trailing && trailing.length > 0) {
    for (const c of trailing) {
      if (c.type === "CommentLine") {
        parts.push(lineSuffix([" ", printCommentNode(c, ctx)]));
      } else {
        const nodeEnd = node.end ?? 0;
        const cStart = c.start ?? 0;
        const onSameLine =
          cStart >= nodeEnd && !ctx.source.slice(nodeEnd, cStart).includes("\n");
        if (onSameLine) {
          parts.push(" ", printCommentNode(c, ctx));
        } else {
          parts.push(hardline, printCommentNode(c, ctx));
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
  quoteMode: "double" | "single" | "preserve"
): string {
  if (quoteMode === "preserve" || raw === undefined || raw.length < 2) {
    return raw ?? JSON.stringify(value);
  }
  const desired = quoteMode === "double" ? '"' : "'";
  const current = raw[0]!;
  if (current === desired || (current !== '"' && current !== "'")) {
    return raw;
  }
  const inner = raw.slice(1, -1);
  let rebuilt = "";
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i]!;
    if (ch === "\\") {
      const next = inner[i + 1];
      if (next === current) {
        // Unescape previously escaped outer quote
        rebuilt += current;
        i++;
      } else if (next !== undefined) {
        rebuilt += "\\" + next;
        i++;
      } else {
        rebuilt += "\\";
      }
    } else if (ch === desired) {
      rebuilt += "\\" + desired;
    } else {
      rebuilt += ch;
    }
  }
  return `${desired}${rebuilt}${desired}`;
}

export function statementNeedsSemicolon(
  node: t.Statement | t.ClassProperty | t.ClassAccessorProperty | t.TSPropertySignature | t.TSMethodSignature | t.TSIndexSignature | t.TSCallSignatureDeclaration | t.TSConstructSignatureDeclaration,
  ctx: JsPrintContext
): boolean {
  const mode = ctx.config.semicolons;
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

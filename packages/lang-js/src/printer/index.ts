import * as t from "@babel/types";
import { concat, type AutoQuoteHints, type Doc, type LanguageId, type ResolvedConfig } from "@the-zone-beautiful/core";
import { CommentTracker, type CommentAttachmentMap } from "../comments.js";
import type { AttachedComment } from "../parser.js";
import { resolveJsFileQuoteHints } from "../quotes.js";
import { withComments, type JsPrintContext } from "./context.js";
import { printExpressionOrHelper, printNodeCore } from "./expressions.js";
import { printJsxNode } from "./jsx.js";
import { needsParens } from "./parens.js";
import { printProgram, printStatementNode } from "./statements.js";
import { printTypeScriptNode } from "./typescript.js";

export interface PrintAstInput {
  readonly file: t.File;
  readonly comments: readonly AttachedComment[];
  readonly attachments: CommentAttachmentMap;
  readonly totalCount: number;
  readonly usedLegacyDecorators: boolean;
}

const childKeyCache = new Map<string, readonly string[]>();

/** Leaf nodes never need parentheses, so their parent key is not worth computing. */
const KEYLESS_NODE_TYPES = new Set([
  "Identifier",
  "StringLiteral",
  "NumericLiteral",
  "BooleanLiteral",
  "NullLiteral",
  "RegExpLiteral",
  "BigIntLiteral",
  "ThisExpression",
  "Super",
  "TemplateElement"
]);

/** Name of the field of `parent` that holds `node`, so key-dependent parenthesization rules always apply. */
function findChildKey(parent: t.Node, node: t.Node): string | undefined {
  if (KEYLESS_NODE_TYPES.has(node.type)) {
    return undefined;
  }
  let keys = childKeyCache.get(parent.type);
  if (!keys) {
    keys = (t.VISITOR_KEYS[parent.type] ?? []) as readonly string[];
    childKeyCache.set(parent.type, keys);
  }
  const rec = parent as unknown as Record<string, unknown>;
  for (const k of keys) {
    const v = rec[k];
    if (v === node) return k;
    if (Array.isArray(v) && v.indexOf(node) !== -1) return k;
  }
  return undefined;
}

export function printAstToDoc(
  parsed: PrintAstInput,
  source: string,
  config: ResolvedConfig,
  languageId: LanguageId,
  autoQuoteHints?: AutoQuoteHints
): { doc: Doc; printedCommentCount: number } {
  const tracker = new CommentTracker(parsed.totalCount);
  const resolvedQuotes = resolveJsFileQuoteHints(parsed.file, config, autoQuoteHints);

  let inForInitializer = false;
  const printNode = (node: t.Node, parent?: t.Node, explicitKey?: string): Doc => {
    // Many call sites omit the child key; infer it so key-dependent parenthesization rules always fire.
    const key = explicitKey ?? (parent ? findChildKey(parent, node) : undefined);
    const previous = inForInitializer;
    if (parent?.type === "ForStatement" && key === "init") {
      inForInitializer = true;
    } else if (inForInitializer && parent && (
      (t.isFunction(parent) && !(t.isArrowFunctionExpression(parent) && node === parent.body)) ||
      t.isArrayExpression(parent) ||
      t.isObjectExpression(parent) ||
      parent.type === "TemplateLiteral" ||
      ((t.isCallExpression(parent) || t.isOptionalCallExpression(parent) || t.isNewExpression(parent)) &&
        node !== parent.callee) ||
      ((t.isMemberExpression(parent) || t.isOptionalMemberExpression(parent)) && node === parent.property)
    )) {
      inForInitializer = false;
    }
    try {
      return printNodeWithComments(node, parent, key);
    } finally {
      inForInitializer = previous;
    }
  };

  const printNodeWithComments = (node: t.Node, parent?: t.Node, key?: string): Doc => {
    if (node.type === "Program") {
      return printProgram(node, ctx);
    }

    const tsDoc = printTypeScriptNode(node, ctx, parent);
    if (tsDoc !== undefined) {
      const wrapped =
        (t.isExpression(node) || t.isTSType(node)) && needsParens(node, parent, key)
          ? concat(["(", tsDoc, ")"])
          : tsDoc;
      return withComments(node, wrapped, ctx);
    }

    const jsxDoc = printJsxNode(node, ctx);
    if (jsxDoc !== undefined) {
      return withComments(node, jsxDoc, ctx);
    }

    const stmtDoc = printStatementNode(node, ctx, parent, key);
    if (stmtDoc !== undefined) {
      return withComments(node, stmtDoc, ctx);
    }

    return printExpressionOrHelper(node, ctx, parsed.file, parent, key);
  };

  const ctx: JsPrintContext = {
    source,
    config,
    languageId,
    resolvedQuotes,
    attachments: parsed.attachments,
    comments: parsed.comments,
    tracker,
    get inForInitializer() {
      return inForInitializer;
    },
    printNode,
    printClassMemberCore: (node, parent) =>
      printTypeScriptNode(node, ctx, parent) ?? printNodeCore(node, ctx, parsed.file, parent),
    printTsNode: (node, parent) => printTypeScriptNode(node, ctx, parent)
  };

  const doc = printNode(parsed.file.program);
  const printedCommentCount = tracker.assertAllPrinted();
  return { doc, printedCommentCount };
}

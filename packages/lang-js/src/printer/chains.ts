import * as t from "@babel/types";
import {
  concat,
  hardline,
  hasLineBreakBetween,
  indent,
  line,
  preserveBreak,
  preserveGroup,
  softline,
  type Doc
} from "@the-zone-beautiful/core";
import { printCommentNode, withComments, type JsPrintContext } from "./context.js";
import { printDelimitedList } from "./collections.js";
import { needsParens } from "./parens.js";

interface ChainLink {
  readonly kind: "member" | "call";
  readonly node: t.MemberExpression | t.OptionalMemberExpression | t.CallExpression | t.OptionalCallExpression;
  readonly dotOffset: number;
}

function unwrapChain(
  expr: t.CallExpression | t.OptionalCallExpression | t.MemberExpression | t.OptionalMemberExpression
): { root: t.Expression | t.Super | t.V8IntrinsicIdentifier; links: ChainLink[] } | null {
  const links: ChainLink[] = [];
  let current: t.Node = expr;
  let memberCount = 0;

  while (
    current.type === "CallExpression" ||
    current.type === "OptionalCallExpression" ||
    current.type === "MemberExpression" ||
    current.type === "OptionalMemberExpression"
  ) {
    const next: t.Node =
      current.type === "CallExpression" || current.type === "OptionalCallExpression"
        ? current.callee
        : current.object;
    if (current.type === "CallExpression" || current.type === "OptionalCallExpression") {
      links.push({ kind: "call", node: current, dotOffset: current.callee.end ?? 0 });
    } else {
      memberCount++;
      links.push({ kind: "member", node: current, dotOffset: current.object.end ?? 0 });
    }
    current = next;
    // Stop unwrapping when a non-optional member/call wraps an optional chain so parens are preserved.
    if (
      (links[links.length - 1]!.node.type === "MemberExpression" ||
        links[links.length - 1]!.node.type === "CallExpression") &&
      (next.type === "OptionalMemberExpression" || next.type === "OptionalCallExpression")
    ) {
      break;
    }
  }

  if (memberCount < 2) {
    return null;
  }

  links.reverse();
  return { root: current as t.Expression | t.Super | t.V8IntrinsicIdentifier, links };
}

/** Formats multi-link method chains (a().b().c()) respecting lineBreaks.methodChains. */
export function tryPrintMethodChain(
  expr: t.CallExpression | t.OptionalCallExpression | t.MemberExpression | t.OptionalMemberExpression,
  ctx: JsPrintContext,
  parent?: t.Node,
  key?: string
): Doc | undefined {
  const chain = unwrapChain(expr);
  if (!chain) {
    return undefined;
  }

  let hasSourceBreak = false;
  for (const link of chain.links) {
    if (link.kind === "member") {
      const m = link.node as t.MemberExpression | t.OptionalMemberExpression;
      const propStart = m.property.start ?? m.end ?? 0;
      if (hasLineBreakBetween(ctx.source, m.object.end ?? 0, propStart)) {
        hasSourceBreak = true;
        break;
      }
    }
    if (
      link.node !== expr &&
      ((ctx.attachments.leading.get(link.node)?.length ?? 0) > 0 ||
        (ctx.attachments.trailing.get(link.node)?.length ?? 0) > 0)
    ) {
      hasSourceBreak = true;
      break;
    }
  }

  const rootKey = chain.links[0]!.kind === "call" ? "callee" : "object";
  const rootDoc = ctx.printNode(chain.root, chain.links[0]!.node, rootKey);
  const mode = ctx.config.lineBreaks.methodChains;
  const breakBeforeMember = preserveBreak(mode, hasSourceBreak, softline);

  const linkDocs: Doc[] = [];
  let i = 0;
  while (i < chain.links.length) {
    const link = chain.links[i]!;
    if (link.kind === "member") {
      const m = link.node as t.MemberExpression | t.OptionalMemberExpression;
      const opt = m.type === "OptionalMemberExpression" && m.optional ? "?." : "";
      const propLeading =
        !m.computed ? ctx.attachments.leading.get(m.property) : undefined;
      let propDoc: Doc;
      let preDotComments: Doc[] = [];
      if (!m.computed && propLeading && propLeading.length > 0 && m.property.type === "Identifier") {
        preDotComments = propLeading.map((c) => [printCommentNode(c, ctx), hardline]);
        const propTrailing = ctx.attachments.trailing.get(m.property);
        if (propTrailing && propTrailing.length > 0) {
          const savedLeading = propLeading.slice();
          // Print Identifier with only its trailing comments via printNodeCore fallback
          const trailingParts: Doc[] = [];
          for (const tc of propTrailing) {
            trailingParts.push(
              tc.type === "CommentLine" ? [" ", printCommentNode(tc, ctx)] : [" ", printCommentNode(tc, ctx)]
            );
          }
          void savedLeading;
          propDoc = concat([m.property.name, ...trailingParts]);
        } else {
          propDoc = m.property.name;
        }
      } else {
        propDoc = m.computed
          ? concat(["[", ctx.printNode(m.property, m, "property"), "]"])
          : ctx.printNode(m.property, m, "property");
      }
      const memberSegCore = m.computed ? [opt, propDoc] : [...preDotComments, opt || ".", propDoc];
      const memberSeg: Doc =
        m !== expr ? withComments(m, concat(memberSegCore), ctx) : concat(memberSegCore);

      // Keep trailing call arguments attached to this member link (e.g., .map(fn))
      const next = chain.links[i + 1];
      if (next && next.kind === "call") {
        const call = next.node as t.CallExpression | t.OptionalCallExpression;
        const callOpt = call.type === "OptionalCallExpression" && call.optional ? "?." : "";
        const typeArgs = call.typeParameters ? ctx.printNode(call.typeParameters, call) : "";
        const openSearchFrom = call.typeParameters?.end ?? call.callee.end ?? 0;
        const openParenIdx = ctx.source.indexOf("(", openSearchFrom);
        const argsDoc = printDelimitedList(
          {
            items: call.arguments,
            openDelim: "(",
            closeDelim: ")",
            openEndOffset: openParenIdx >= 0 ? openParenIdx + 1 : openSearchFrom + 1,
            closeStartOffset: (call.end ?? 1) - 1,
            mode: ctx.config.lineBreaks.callArgs,
            bracketSpacing: false,
            trailingCommaCategory: "all",
            containerNode: call,
            printItem: (arg) => ctx.printNode(arg, call)
          },
          ctx
        );
        const callCore = concat([memberSeg, callOpt, typeArgs, argsDoc]);
        const wrappedCall = call !== expr ? withComments(call, callCore, ctx) : callCore;
        linkDocs.push(breakBeforeMember, wrappedCall);
        i += 2;
        continue;
      }

      linkDocs.push(breakBeforeMember, memberSeg);
      i++;
      continue;
    }

    // Direct call on root before any member links (e.g., fn().a().b())
    const call = link.node as t.CallExpression | t.OptionalCallExpression;
    const callOpt = call.type === "OptionalCallExpression" && call.optional ? "?." : "";
    const typeArgs = call.typeParameters ? ctx.printNode(call.typeParameters, call) : "";
    const openSearchFrom = call.typeParameters?.end ?? call.callee.end ?? 0;
    const openParenIdx = ctx.source.indexOf("(", openSearchFrom);
    const argsDoc = printDelimitedList(
      {
        items: call.arguments,
        openDelim: "(",
        closeDelim: ")",
        openEndOffset: openParenIdx >= 0 ? openParenIdx + 1 : openSearchFrom + 1,
        closeStartOffset: (call.end ?? 1) - 1,
        mode: ctx.config.lineBreaks.callArgs,
        bracketSpacing: false,
        trailingCommaCategory: "all",
        containerNode: call,
        printItem: (arg) => ctx.printNode(arg, call)
      },
      ctx
    );
    const callCore = concat([callOpt, typeArgs, argsDoc]);
    linkDocs.push(call !== expr ? withComments(call, callCore, ctx) : callCore);
    i++;
  }

  // Separate leading root-call links from indented chain links
  const firstBreakIdx = linkDocs.findIndex((d) => d === breakBeforeMember);
  const head = firstBreakIdx > 0 ? [rootDoc, ...linkDocs.slice(0, firstBreakIdx)] : [rootDoc];
  const tail = firstBreakIdx >= 0 ? linkDocs.slice(firstBreakIdx) : linkDocs;

  const core = preserveGroup(mode, hasSourceBreak, [
    ...head,
    tail.length > 0 ? indent(tail) : ""
  ]);
  const wrapped = needsParens(expr, parent, key) ? concat(["(", core, ")"]) : core;
  return withComments(expr, wrapped, ctx);
}

/** Formats ternary ConditionalExpression respecting lineBreaks.ternary and nested chains. */
export function printConditionalExpression(
  node: t.ConditionalExpression,
  ctx: JsPrintContext,
  parent?: t.Node,
  key?: string
): Doc {
  const hasBreak =
    hasLineBreakBetween(ctx.source, node.test.end ?? 0, node.consequent.start ?? 0) ||
    hasLineBreakBetween(ctx.source, node.consequent.end ?? 0, node.alternate.start ?? 0);

  const mode = ctx.config.lineBreaks.ternary;
  const isNested = parent?.type === "ConditionalExpression" && key === "alternate";

  const testDoc = ctx.printNode(node.test, node, "test");
  const consequentDoc = ctx.printNode(node.consequent, node, "consequent");
  const alternateDoc = ctx.printNode(node.alternate, node, "alternate");

  const sep = preserveBreak(mode, hasBreak, line);
  const inner = concat([
    testDoc,
    indent([sep, "? ", consequentDoc, sep, ": ", alternateDoc])
  ]);

  const body = isNested && sep === hardline ? inner : preserveGroup(mode, hasBreak, inner);
  const wrapped = needsParens(node, parent, key) ? concat(["(", body, ")"]) : body;
  return withComments(node, wrapped, ctx);
}

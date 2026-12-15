import * as t from "@babel/types";
import {
  concat,
  group,
  hardline,
  hasLineBreakBetween,
  indent,
  join,
  preserveBreak,
  preserveGroup,
  softline,
  type Doc
} from "@the-zone-beautiful/core";
import { withComments, type JsPrintContext } from "./context.js";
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
    if (current.type === "CallExpression" || current.type === "OptionalCallExpression") {
      links.push({ kind: "call", node: current, dotOffset: current.callee.end ?? 0 });
      current = current.callee;
    } else {
      memberCount++;
      links.push({ kind: "member", node: current, dotOffset: current.object.end ?? 0 });
      current = current.object;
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
  }

  const rootDoc = ctx.printNode(chain.root, chain.links[0]!.node, "object");
  const mode = ctx.config.lineBreaks.methodChains;
  const breakBeforeMember = preserveBreak(mode, hasSourceBreak, softline);

  const linkDocs: Doc[] = [];
  let i = 0;
  while (i < chain.links.length) {
    const link = chain.links[i]!;
    if (link.kind === "member") {
      const m = link.node as t.MemberExpression | t.OptionalMemberExpression;
      const opt = m.type === "OptionalMemberExpression" && m.optional ? "?." : "";
      const propDoc = m.computed
        ? concat(["[", ctx.printNode(m.property, m, "property"), "]"])
        : ctx.printNode(m.property, m, "property");
      const memberSeg = m.computed ? [opt, propDoc] : [opt || ".", propDoc];

      // Keep trailing call arguments attached to this member link (e.g., .map(fn))
      const next = chain.links[i + 1];
      if (next && next.kind === "call") {
        const call = next.node as t.CallExpression | t.OptionalCallExpression;
        const callOpt = call.type === "OptionalCallExpression" && call.optional ? "?." : "";
        const typeArgs = call.typeParameters ? ctx.printNode(call.typeParameters, call) : "";
        const argsDoc = printDelimitedList(
          {
            items: call.arguments,
            openDelim: "(",
            closeDelim: ")",
            openEndOffset: (call.typeParameters?.end ?? call.callee.end ?? 0) + 1,
            closeStartOffset: (call.end ?? 1) - 1,
            mode: ctx.config.lineBreaks.callArgs,
            bracketSpacing: false,
            trailingCommaCategory: "all",
            containerNode: call,
            printItem: (arg) => ctx.printNode(arg, call)
          },
          ctx
        );
        linkDocs.push(breakBeforeMember, ...memberSeg, callOpt, typeArgs, argsDoc);
        i += 2;
        continue;
      }

      linkDocs.push(breakBeforeMember, ...memberSeg);
      i++;
      continue;
    }

    // Direct call on root before any member links (e.g., fn().a().b())
    const call = link.node as t.CallExpression | t.OptionalCallExpression;
    const callOpt = call.type === "OptionalCallExpression" && call.optional ? "?." : "";
    const typeArgs = call.typeParameters ? ctx.printNode(call.typeParameters, call) : "";
    const argsDoc = printDelimitedList(
      {
        items: call.arguments,
        openDelim: "(",
        closeDelim: ")",
        openEndOffset: (call.typeParameters?.end ?? call.callee.end ?? 0) + 1,
        closeStartOffset: (call.end ?? 1) - 1,
        mode: ctx.config.lineBreaks.callArgs,
        bracketSpacing: false,
        trailingCommaCategory: "all",
        containerNode: call,
        printItem: (arg) => ctx.printNode(arg, call)
      },
      ctx
    );
    linkDocs.push(callOpt, typeArgs, argsDoc);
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

  const sepBreak = mode === "expand" || (mode === "preserve" && hasBreak) ? hardline : " ";
  const inner = concat([
    ctx.printNode(node.test, node, "test"),
    sepBreak === hardline ? indent([hardline, "? ", ctx.printNode(node.consequent, node, "consequent")]) : group([indent([softline, "? ", ctx.printNode(node.consequent, node, "consequent")])]),
    sepBreak === hardline
      ? indent([hardline, ": ", ctx.printNode(node.alternate, node, "alternate")])
      : group([indent([softline, ": ", ctx.printNode(node.alternate, node, "alternate")])])
  ]);

  if (sepBreak !== hardline) {
    // Flat ternary with single spaces when fitting within printWidth
    const flatOrWrapped = preserveGroup(mode, hasBreak, [
      ctx.printNode(node.test, node, "test"),
      indent([
        ctx.config.lineBreaks.ternary === "collapse" ? " ? " : " ? ",
        ctx.printNode(node.consequent, node, "consequent"),
        " : ",
        ctx.printNode(node.alternate, node, "alternate")
      ])
    ]);
    const wrapped = needsParens(node, parent, key) ? concat(["(", flatOrWrapped, ")"]) : flatOrWrapped;
    return withComments(node, wrapped, ctx);
  }

  const body = isNested ? inner : preserveGroup(mode, hasBreak, inner);
  const wrapped = needsParens(node, parent, key) ? concat(["(", body, ")"]) : body;
  return withComments(node, wrapped, ctx);
}

import {
  concat,
  group,
  hardline,
  ifBreak,
  indent,
  line,
  softline,
  verbatim,
  type Doc,
  type FormatContext
} from "@the-zone-beautiful/core";
import type {
  JsonArrayElementNode,
  JsonArrayNode,
  JsonComment,
  JsonMode,
  JsonObjectNode,
  JsonParsedAst,
  JsonPropertyNode,
  JsonValueNode
} from "./parser.js";

function clampBlankLines(prevEndLine: number, nextStartLine: number, maxBlankLines: number): number {
  const rawGap = Math.max(0, nextStartLine - prevEndLine - 1);
  return Math.min(rawGap, maxBlankLines);
}

function hardlines(count: number): Doc[] {
  const out: Doc[] = [];
  for (let i = 0; i < count; i++) {
    out.push(hardline);
  }
  return out;
}

/** A line comment or a multi-line block comment cannot sit inside a flat container. */
function hasBreakingComment(comments: readonly JsonComment[]): boolean {
  return comments.some((c) => c.kind === "line" || c.text.includes("\n"));
}

function shouldEmitTrailingComma(
  mode: JsonMode,
  configTrailingComma: FormatContext["config"]["trailingComma"],
  sourceHadTrailingComma: boolean
): boolean {
  if (mode === "json") {
    return false;
  }
  switch (configTrailingComma) {
    case "all":
    case "es5":
      return true;
    case "none":
      return false;
    case "preserve":
      return sourceHadTrailingComma;
  }
}

export function printJsonToDoc(
  parsed: JsonParsedAst,
  ctx: FormatContext
): { doc: Doc; printedCommentCount: number } {
  let printedCommentCount = 0;
  const maxBlankLines = ctx.config.maxBlankLines;

  // Tools that read a .json file often reject trailing commas, even when they allow comments: never add one there.
  const trailingComma =
    ctx.filePath?.toLowerCase().endsWith(".json") && ctx.config.trailingComma !== "none"
      ? "preserve"
      : ctx.config.trailingComma;

  const printComment = (comment: JsonComment): Doc => {
    printedCommentCount++;
    // Verbatim keeps the printer from trimming lines or dropping blank ones inside the comment.
    return comment.text.includes("\n") ? verbatim(comment.text.replace(/\r\n/g, "\n")) : comment.text;
  };

  const printCommentBlock = (
    comments: readonly JsonComment[],
    prevEndLine: number | undefined
  ): { docs: Doc[]; lastEndLine: number | undefined } => {
    const docs: Doc[] = [];
    let last = prevEndLine;
    for (const c of comments) {
      if (last !== undefined) {
        const blanks = clampBlankLines(last, c.startLine, maxBlankLines);
        docs.push(...hardlines(1 + blanks));
      }
      docs.push(printComment(c));
      last = c.endLine;
    }
    return { docs, lastEndLine: last };
  };

  // A line comment runs to the end of its line, so whatever follows one starts on a new line.
  const printInlineComments = (comments: readonly JsonComment[]): Doc[] => {
    const docs: Doc[] = [];
    let separator: Doc = " ";
    for (const c of comments) {
      docs.push(separator, printComment(c));
      separator = c.kind === "line" ? hardline : " ";
    }
    return docs;
  };

  /** Inline comments that more code follows. */
  const printInlineCommentsSafe = (comments: readonly JsonComment[]): Doc[] => {
    const docs = printInlineComments(comments);
    if (comments[comments.length - 1]?.kind === "line") {
      docs.push(hardline);
    }
    return docs;
  };

  const hasMustBreakInObject = (node: JsonObjectNode): boolean => {
    if (hasBreakingComment(node.trailingInnerComments)) {
      return true;
    }
    for (const p of node.properties) {
      if (
        hasBreakingComment(p.leadingComments) ||
        hasBreakingComment(p.beforeColonComments) ||
        hasBreakingComment(p.afterColonComments) ||
        hasBreakingComment(p.trailingComments)
      ) {
        return true;
      }
    }
    return false;
  };

  const hasMustBreakInArray = (node: JsonArrayNode): boolean => {
    if (hasBreakingComment(node.trailingInnerComments)) {
      return true;
    }
    for (const el of node.elements) {
      if (hasBreakingComment(el.leadingComments) || hasBreakingComment(el.trailingComments)) {
        return true;
      }
    }
    return false;
  };

  const shouldBreakContainer = (
    mode: "preserve" | "collapse" | "expand",
    hasSourceBreak: boolean,
    mustBreak: boolean
  ): boolean => {
    if (mustBreak) {
      return true;
    }
    if (mode === "expand") {
      return true;
    }
    if (mode === "preserve" && hasSourceBreak) {
      return true;
    }
    return false;
  };

  const printValue = (node: JsonValueNode): Doc => {
    switch (node.type) {
      case "string":
      case "number":
      case "boolean":
      case "null":
        return node.raw;
      case "object":
        return printObject(node);
      case "array":
        return printArray(node);
    }
  };

  const printProperty = (prop: JsonPropertyNode, includeComma: boolean): Doc => {
    const parts: Doc[] = [prop.keyRaw];
    if (prop.beforeColonComments.length > 0) {
      parts.push(...printInlineCommentsSafe(prop.beforeColonComments));
    }
    parts.push(":");
    if (prop.afterColonComments.length > 0) {
      parts.push(...printInlineCommentsSafe(prop.afterColonComments));
    }
    if (prop.afterColonComments[prop.afterColonComments.length - 1]?.kind !== "line") {
      parts.push(" ");
    }
    parts.push(printValue(prop.value));
    if (includeComma) {
      parts.push(",");
    }
    if (prop.trailingComments.length > 0) {
      parts.push(...printInlineComments(prop.trailingComments));
    }
    return concat(parts);
  };

  const printElement = (el: JsonArrayElementNode, includeComma: boolean): Doc => {
    const parts: Doc[] = [printValue(el.value)];
    if (includeComma) {
      parts.push(",");
    }
    if (el.trailingComments.length > 0) {
      parts.push(...printInlineComments(el.trailingComments));
    }
    return concat(parts);
  };

  const printObject = (node: JsonObjectNode): Doc => {
    if (node.properties.length === 0 && node.trailingInnerComments.length === 0) {
      return "{}";
    }

    const mustBreak = hasMustBreakInObject(node);
    const lbMode = ctx.config.lineBreaks.objectLiteral;

    // Empty object containing only comments
    if (node.properties.length === 0) {
      const innerBreak = mustBreak || node.hasSourceBreak;
      if (innerBreak) {
        const block = printCommentBlock(node.trailingInnerComments, undefined);
        return concat(["{", indent([hardline, ...block.docs]), hardline, "}"]);
      }
      const pad = ctx.config.bracketSpacing ? " " : "";
      const inline = node.trailingInnerComments.map((c) => printComment(c));
      return concat([`{${pad}`, inline.length === 1 ? inline[0]! : concat(inline.flatMap((d, i) => (i === 0 ? [d] : [" ", d]))), `${pad}}`]);
    }

    const forceBreak = shouldBreakContainer(lbMode, node.hasSourceBreak, mustBreak);
    const lastProp = node.properties[node.properties.length - 1]!;
    const trailingCommaMulti = shouldEmitTrailingComma(
      parsed.mode,
      trailingComma,
      lastProp.hasTrailingComma
    );

    if (forceBreak) {
      const bodyParts: Doc[] = [];
      let prevEndLine: number | undefined;

      for (let i = 0; i < node.properties.length; i++) {
        const prop = node.properties[i]!;
        const isLast = i === node.properties.length - 1;
        const emitComma = !isLast || trailingCommaMulti;

        if (prop.leadingComments.length > 0) {
          const leadBlock = printCommentBlock(prop.leadingComments, prevEndLine);
          bodyParts.push(...leadBlock.docs);
          prevEndLine = leadBlock.lastEndLine;
        }

        if (prevEndLine !== undefined) {
          const blanks = clampBlankLines(prevEndLine, prop.startLine, maxBlankLines);
          bodyParts.push(...hardlines(1 + blanks));
        }

        bodyParts.push(printProperty(prop, emitComma));
        prevEndLine = prop.trailingComments.length > 0
          ? prop.trailingComments[prop.trailingComments.length - 1]!.endLine
          : prop.endLine;
      }

      if (node.trailingInnerComments.length > 0) {
        const tailBlock = printCommentBlock(node.trailingInnerComments, prevEndLine);
        bodyParts.push(...tailBlock.docs);
      }

      return concat(["{", indent([hardline, ...bodyParts]), hardline, "}"]);
    }

    // Flat-capable group (no line comments; may wrap if exceeding printWidth)
    const pad: Doc = ctx.config.bracketSpacing ? line : softline;
    const items: Doc[] = [];

    for (let i = 0; i < node.properties.length; i++) {
      const prop = node.properties[i]!;
      const isLast = i === node.properties.length - 1;
      const leadDocs: Doc[] = [];
      for (const c of prop.leadingComments) {
        leadDocs.push(printComment(c), line);
      }
      const commaDoc: Doc = isLast
        ? trailingCommaMulti
          ? ifBreak(",", "")
          : ""
        : ",";

      const propParts: Doc[] = [...leadDocs, prop.keyRaw];
      for (const c of prop.beforeColonComments) {
        propParts.push(" ", printComment(c));
      }
      propParts.push(":");
      for (const c of prop.afterColonComments) {
        propParts.push(" ", printComment(c));
      }
      propParts.push(" ", printValue(prop.value), commaDoc);
      for (const c of prop.trailingComments) {
        propParts.push(" ", printComment(c));
      }
      if (i > 0) {
        items.push(line);
      }
      items.push(concat(propParts));
    }

    if (node.trailingInnerComments.length > 0) {
      for (const c of node.trailingInnerComments) {
        items.push(line, printComment(c));
      }
    }

    return group(["{", indent([pad, ...items]), pad, "}"]);
  };

  const printArray = (node: JsonArrayNode): Doc => {
    if (node.elements.length === 0 && node.trailingInnerComments.length === 0) {
      return "[]";
    }

    const mustBreak = hasMustBreakInArray(node);
    const lbMode = ctx.config.lineBreaks.arrayLiteral;

    if (node.elements.length === 0) {
      const innerBreak = mustBreak || node.hasSourceBreak;
      if (innerBreak) {
        const block = printCommentBlock(node.trailingInnerComments, undefined);
        return concat(["[", indent([hardline, ...block.docs]), hardline, "]"]);
      }
      const inline = node.trailingInnerComments.map((c) => printComment(c));
      return concat(["[", inline.length === 1 ? inline[0]! : concat(inline.flatMap((d, i) => (i === 0 ? [d] : [" ", d]))), "]"]);
    }

    const forceBreak = shouldBreakContainer(lbMode, node.hasSourceBreak, mustBreak);
    const lastEl = node.elements[node.elements.length - 1]!;
    const trailingCommaMulti = shouldEmitTrailingComma(
      parsed.mode,
      trailingComma,
      lastEl.hasTrailingComma
    );

    if (forceBreak) {
      const bodyParts: Doc[] = [];
      let prevEndLine: number | undefined;

      for (let i = 0; i < node.elements.length; i++) {
        const el = node.elements[i]!;
        const isLast = i === node.elements.length - 1;
        const emitComma = !isLast || trailingCommaMulti;

        if (el.leadingComments.length > 0) {
          const leadBlock = printCommentBlock(el.leadingComments, prevEndLine);
          bodyParts.push(...leadBlock.docs);
          prevEndLine = leadBlock.lastEndLine;
        }

        if (prevEndLine !== undefined) {
          const blanks = clampBlankLines(prevEndLine, el.startLine, maxBlankLines);
          bodyParts.push(...hardlines(1 + blanks));
        }

        bodyParts.push(printElement(el, emitComma));
        prevEndLine = el.trailingComments.length > 0
          ? el.trailingComments[el.trailingComments.length - 1]!.endLine
          : el.endLine;
      }

      if (node.trailingInnerComments.length > 0) {
        const tailBlock = printCommentBlock(node.trailingInnerComments, prevEndLine);
        bodyParts.push(...tailBlock.docs);
      }

      return concat(["[", indent([hardline, ...bodyParts]), hardline, "]"]);
    }

    const items: Doc[] = [];
    for (let i = 0; i < node.elements.length; i++) {
      const el = node.elements[i]!;
      const isLast = i === node.elements.length - 1;
      const leadDocs: Doc[] = [];
      for (const c of el.leadingComments) {
        leadDocs.push(printComment(c), line);
      }
      const commaDoc: Doc = isLast
        ? trailingCommaMulti
          ? ifBreak(",", "")
          : ""
        : ",";

      const elParts: Doc[] = [...leadDocs, printValue(el.value), commaDoc];
      for (const c of el.trailingComments) {
        elParts.push(" ", printComment(c));
      }
      if (i > 0) {
        items.push(line);
      }
      items.push(concat(elParts));
    }

    if (node.trailingInnerComments.length > 0) {
      for (const c of node.trailingInnerComments) {
        items.push(line, printComment(c));
      }
    }

    return group(["[", indent([softline, ...items]), softline, "]"]);
  };

  const parts: Doc[] = [];
  let prevLine: number | undefined;

  if (parsed.leadingComments.length > 0) {
    const lead = printCommentBlock(parsed.leadingComments, undefined);
    parts.push(...lead.docs);
    prevLine = lead.lastEndLine;
  }

  if (prevLine !== undefined) {
    const blanks = clampBlankLines(prevLine, parsed.root.startLine, maxBlankLines);
    parts.push(...hardlines(1 + blanks));
  }

  parts.push(printValue(parsed.root));
  prevLine = parsed.root.endLine;

  if (parsed.trailingComments.length > 0) {
    const tail = printCommentBlock(parsed.trailingComments, prevLine);
    parts.push(...tail.docs);
  }

  return { doc: concat(parts), printedCommentCount };
}

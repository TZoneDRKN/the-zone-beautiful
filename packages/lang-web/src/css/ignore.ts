import type { ChildNode } from "postcss";
import { countRawCssComments, getRawCssString } from "./parser.js";

export function isCssIgnoreComment(text: string): boolean {
  return /^\s*tzone-ignore(?:\s|$)/i.test(text);
}

export function isCssIgnoreStart(text: string): boolean {
  return /^\s*tzone-ignore-start\s*$/i.test(text);
}

export function isCssIgnoreEnd(text: string): boolean {
  return /^\s*tzone-ignore-end\s*$/i.test(text);
}

export function countCommentsInCssNode(node: ChildNode, isScss: boolean): number {
  let count = 0;

  const visit = (cur: ChildNode): void => {
    if (cur.type === "comment") {
      count++;
      return;
    }

    if (cur.type === "rule") {
      count += countRawCssComments(getRawCssString(cur.raws.selector, isScss), isScss);
      count += countRawCssComments(cur.raws.between, isScss);
      cur.each(visit);
      return;
    }

    if (cur.type === "decl") {
      count += countRawCssComments(getRawCssString(cur.raws.value, isScss), isScss);
      count += countRawCssComments(cur.raws.between, isScss);
      if (typeof cur.raws.important === "string") {
        count += countRawCssComments(cur.raws.important, isScss);
      }
      return;
    }

    if (cur.type === "atrule") {
      count += countRawCssComments(getRawCssString(cur.raws.params, isScss), isScss);
      count += countRawCssComments(cur.raws.between, isScss);
      count += countRawCssComments(cur.raws.afterName, isScss);
      cur.each(visit);
    }
  };

  visit(node);
  return count;
}

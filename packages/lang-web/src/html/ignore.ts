import type { HtmlElement, HtmlNode } from "./parser.js";

export function isHtmlIgnoreComment(data: string): boolean {
  const trimmed = data.trim();
  return trimmed === "tzone-ignore" || trimmed.startsWith("tzone-ignore ");
}

export function isHtmlIgnoreStart(data: string): boolean {
  return data.trim() === "tzone-ignore-start";
}

export function isHtmlIgnoreEnd(data: string): boolean {
  return data.trim() === "tzone-ignore-end";
}

export function countHtmlCommentsInNode(node: HtmlNode): number {
  let count = 0;
  const stack: HtmlNode[] = [node];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    if (cur.nodeName === "#comment") {
      count++;
      continue;
    }
    if ("childNodes" in cur && Array.isArray(cur.childNodes)) {
      for (const child of cur.childNodes) {
        stack.push(child);
      }
    }
    if ("tagName" in cur) {
      const tpl = (cur as unknown as { content?: { childNodes?: HtmlNode[] } }).content;
      if (tpl?.childNodes) {
        for (const child of tpl.childNodes) {
          stack.push(child);
        }
      }
    }
  }
  return count;
}

export function getElementRawSpan(el: HtmlElement): { start: number; end: number } | undefined {
  const loc = el.sourceCodeLocation;
  if (!loc) {
    return undefined;
  }
  return { start: loc.startOffset, end: loc.endOffset };
}

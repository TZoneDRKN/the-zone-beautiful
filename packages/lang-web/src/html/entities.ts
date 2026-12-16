import type { Token } from "parse5";
import { chooseSmartQuote, type QuoteMode } from "@the-zone-beautiful/core";
import type { HtmlElement } from "./parser.js";

export function escapeHtmlText(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function escapeHtmlAttrContent(value: string, quoteChar: '"' | "'"): string {
  const base = value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
  return quoteChar === '"' ? base.replaceAll('"', "&quot;") : base.replaceAll("'", "&#39;");
}

function detectSourceQuote(
  source: string,
  attrLoc: { startOffset: number; endOffset: number } | undefined
): { hasEquals: boolean; quote: '"' | "'" } {
  if (!attrLoc) {
    return { hasEquals: true, quote: '"' };
  }
  const raw = source.slice(attrLoc.startOffset, attrLoc.endOffset);
  const eqIdx = raw.indexOf("=");
  if (eqIdx === -1) {
    return { hasEquals: false, quote: '"' };
  }
  const afterEq = raw.slice(eqIdx + 1).trimStart();
  if (afterEq.startsWith("'")) {
    return { hasEquals: true, quote: "'" };
  }
  return { hasEquals: true, quote: '"' };
}

/** Formats an HTML attribute preserving boolean attributes and fewest-escapes entities cleanly. */
export function formatHtmlAttribute(
  attr: Token.Attribute,
  el: HtmlElement,
  source: string,
  quoteMode: Exclude<QuoteMode, "auto">
): string {
  const attrKey = attr.prefix ? `${attr.prefix}:${attr.name}` : attr.name;
  const attrLoc = el.sourceCodeLocation?.attrs?.[attrKey] ?? el.sourceCodeLocation?.attrs?.[attr.name];
  const srcInfo = detectSourceQuote(source, attrLoc);

  if (!srcInfo.hasEquals && attr.value === "") {
    return attrKey;
  }

  let quoteChar: '"' | "'";
  if (quoteMode === "preserve") {
    quoteChar = srcInfo.quote;
  } else {
    quoteChar = chooseSmartQuote(attr.value, quoteMode) === "single" ? "'" : '"';
  }

  return `${attrKey}=${quoteChar}${escapeHtmlAttrContent(attr.value, quoteChar)}${quoteChar}`;
}

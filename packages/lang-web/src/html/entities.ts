import type { Token } from "parse5";
import { chooseSmartQuote, verbatim, type Doc, type QuoteMode } from "@the-zone-beautiful/core";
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

function resolveSourceAttributeName(
  defaultKey: string,
  source: string,
  attrLoc: { startOffset: number; endOffset: number } | undefined
): string {
  if (!attrLoc) {
    return defaultKey;
  }
  const raw = source.slice(attrLoc.startOffset, attrLoc.endOffset);
  const eqIdx = raw.indexOf("=");
  const rawName = (eqIdx === -1 ? raw : raw.slice(0, eqIdx)).trim();
  if (
    rawName.length === defaultKey.length &&
    rawName !== defaultKey &&
    rawName.toLowerCase() === defaultKey.toLowerCase() &&
    /[*\[\]()@:#]/.test(rawName)
  ) {
    return rawName;
  }
  return defaultKey;
}

/** Returns the attribute value exactly as written (character references intact), or undefined when unknown. */
function readRawAttributeValue(
  source: string,
  attrLoc: { startOffset: number; endOffset: number } | undefined
): string | undefined {
  if (!attrLoc) {
    return undefined;
  }
  const raw = source.slice(attrLoc.startOffset, attrLoc.endOffset);
  const eqIdx = raw.indexOf("=");
  if (eqIdx === -1) {
    return undefined;
  }
  const afterEq = raw.slice(eqIdx + 1).trimStart();
  const first = afterEq[0];
  if ((first === '"' || first === "'") && afterEq.length >= 2 && afterEq.endsWith(first)) {
    return afterEq.slice(1, -1);
  }
  return first === '"' || first === "'" ? undefined : afterEq;
}

/** Formats an HTML attribute preserving boolean attributes and fewest-escapes entities cleanly. */
export function formatHtmlAttribute(
  attr: Token.Attribute,
  el: HtmlElement,
  source: string,
  quoteMode: Exclude<QuoteMode, "auto">
): Doc {
  const baseKey = attr.prefix ? `${attr.prefix}:${attr.name}` : attr.name;
  const attrsLoc = el.sourceCodeLocation?.attrs;
  const attrLoc =
    attrsLoc?.[baseKey] ?? attrsLoc?.[baseKey.toLowerCase()] ?? attrsLoc?.[attr.name.toLowerCase()];
  const attrKey = resolveSourceAttributeName(baseKey, source, attrLoc);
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

  const rawValue = readRawAttributeValue(source, attrLoc);
  const content =
    rawValue !== undefined
      ? quoteChar === '"'
        ? rawValue.replaceAll('"', "&quot;").replace(/&(?:apos|#39|#x27);/gi, "'")
        : rawValue.replaceAll("'", "&#39;").replace(/&(?:quot|#34|#x22);/gi, '"')
      : escapeHtmlAttrContent(attr.value, quoteChar);
  const formatted = `${attrKey}=${quoteChar}${content}${quoteChar}`;
  return formatted.includes("\n") ? verbatim(formatted) : formatted;
}

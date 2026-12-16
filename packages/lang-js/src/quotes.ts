import * as t from "@babel/types";
import {
  chooseSmartQuote,
  decodeOuterQuoteEscapes,
  isNeutralQuoteContent,
  rewriteStringLiteralWithSmartQuotes,
  type AutoQuoteHints,
  type QuoteChoice,
  type QuoteMode,
  type QuotePropsMode,
  type ResolvedConfig
} from "@the-zone-beautiful/core";

export type ResolvedSingleOrPreserve = Exclude<QuoteMode, "auto">;

export interface ResolvedJsQuotes {
  readonly jsImports: ResolvedSingleOrPreserve;
  readonly jsStrings: ResolvedSingleOrPreserve;
  readonly jsxAttributes: ResolvedSingleOrPreserve;
}

const VALID_UNQUOTED_IDENTIFIER_RE = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

/** Formats a JS/TS StringLiteral using the resolved quote mode and fewest-escapes rule. */
export function formatJsStringLiteral(
  raw: string | undefined,
  value: string,
  mode: ResolvedSingleOrPreserve
): string {
  const effectiveRaw = raw ?? JSON.stringify(value);
  return rewriteStringLiteralWithSmartQuotes(effectiveRaw, mode);
}

/**
 * Formats a direct JSXAttribute StringLiteral using JSX-safe quote rules.
 * JSX string attributes do not process JS backslash escapes; mixed-quote values are preserved verbatim.
 */
export function formatJsxStringLiteral(
  raw: string | undefined,
  value: string,
  mode: ResolvedSingleOrPreserve
): string {
  const effectiveRaw = raw ?? JSON.stringify(value);
  if (mode === "preserve" || effectiveRaw.length < 2) {
    return effectiveRaw;
  }
  const current = effectiveRaw[0]!;
  if (current !== '"' && current !== "'") {
    return effectiveRaw;
  }
  const inner = effectiveRaw.slice(1, -1);
  const hasDouble = inner.includes('"') || inner.includes("&quot;");
  const hasSingle = inner.includes("'") || inner.includes("&apos;") || inner.includes("&#39;");

  if (hasDouble && hasSingle) {
    return effectiveRaw;
  }

  let target: QuoteChoice;
  if (hasDouble) {
    target = "single";
  } else if (hasSingle) {
    target = "double";
  } else {
    target = mode;
  }

  const desiredChar = target === "double" ? '"' : "'";
  if (current === desiredChar) {
    return effectiveRaw;
  }
  return `${desiredChar}${inner}${desiredChar}`;
}

function getStringOuterInfo(node: t.StringLiteral): { outer: '"' | "'"; innerDecoded: string } | undefined {
  const raw = (node.extra as { raw?: string } | undefined)?.raw;
  if (!raw || raw.length < 2) {
    return undefined;
  }
  const outer = raw[0];
  if (outer !== '"' && outer !== "'") {
    return undefined;
  }
  return {
    outer,
    innerDecoded: decodeOuterQuoteEscapes(raw.slice(1, -1), outer)
  };
}

function isJsxAttributeStringNeutral(raw: string): boolean {
  if (raw.length < 2) {
    return true;
  }
  const outer = raw[0];
  if (outer !== '"' && outer !== "'") {
    return true;
  }
  const inner = raw.slice(1, -1);
  const opposite = outer === '"' ? "'" : '"';
  const hasOpposite =
    inner.includes(opposite) ||
    (opposite === "'" ? inner.includes("&apos;") || inner.includes("&#39;") : inner.includes("&quot;"));
  const hasOuter =
    inner.includes(outer) ||
    (outer === "'" ? inner.includes("&apos;") || inner.includes("&#39;") : inner.includes("&quot;"));
  return hasOpposite && !hasOuter;
}

/** Walks the Babel AST in source order to anchor any "auto" quote categories. */
export function resolveJsFileQuoteHints(
  file: t.File,
  config: ResolvedConfig,
  providedHints?: AutoQuoteHints
): ResolvedJsQuotes {
  const needJsImports = config.quotes === "auto" && providedHints?.jsImports === undefined;
  const needJsStrings = config.quotes === "auto" && providedHints?.jsStrings === undefined;
  const needJsxAttrs = config.jsxQuotes === "auto" && providedHints?.jsxAttributes === undefined;

  let detectedImports: QuoteChoice | undefined;
  let detectedStrings: QuoteChoice | undefined;
  let detectedJsxAttrs: QuoteChoice | undefined;

  if (needJsImports || needJsStrings || needJsxAttrs) {
    const visit = (node: t.Node, isModuleSource: boolean, isJsxAttrValue: boolean): void => {
      if (
        (!needJsImports || detectedImports !== undefined) &&
        (!needJsStrings || detectedStrings !== undefined) &&
        (!needJsxAttrs || detectedJsxAttrs !== undefined)
      ) {
        return;
      }

      if (node.type === "Directive" || node.type === "DirectiveLiteral") {
        return;
      }

      if (node.type === "StringLiteral") {
        if (isJsxAttrValue) {
          if (needJsxAttrs && detectedJsxAttrs === undefined) {
            const raw = (node.extra as { raw?: string } | undefined)?.raw;
            if (raw && !isJsxAttributeStringNeutral(raw)) {
              detectedJsxAttrs = raw[0] === "'" ? "single" : "double";
            }
          }
          return;
        }
        if (isModuleSource) {
          if (needJsImports && detectedImports === undefined) {
            const info = getStringOuterInfo(node);
            if (info && !isNeutralQuoteContent(info.innerDecoded, info.outer)) {
              detectedImports = info.outer === "'" ? "single" : "double";
            }
          }
          return;
        }
        if (needJsStrings && detectedStrings === undefined) {
          const info = getStringOuterInfo(node);
          if (info && !isNeutralQuoteContent(info.innerDecoded, info.outer)) {
            detectedStrings = info.outer === "'" ? "single" : "double";
          }
        }
        return;
      }

      const keys = t.VISITOR_KEYS[node.type];
      if (!keys) {
        return;
      }
      for (const key of keys) {
        const child = (node as unknown as Record<string, unknown>)[key];
        if (!child) {
          continue;
        }
        const childIsSource =
          (key === "source" &&
            (node.type === "ImportDeclaration" ||
              node.type === "ExportNamedDeclaration" ||
              node.type === "ExportAllDeclaration")) ||
          (node.type === "ImportAttribute" && (key === "key" || key === "value")) ||
          (node.type === "ImportSpecifier" && key === "imported") ||
          (node.type === "ExportSpecifier" && (key === "local" || key === "exported")) ||
          (node.type === "ExportNamespaceSpecifier" && key === "exported") ||
          (node.type === "TSExternalModuleReference" && key === "expression");
        const childIsJsxAttr = node.type === "JSXAttribute" && key === "value";

        if (Array.isArray(child)) {
          for (const item of child) {
            if (item && typeof item === "object" && typeof (item as t.Node).type === "string") {
              visit(item as t.Node, false, false);
            }
          }
        } else if (typeof child === "object" && typeof (child as t.Node).type === "string") {
          visit(child as t.Node, childIsSource, childIsJsxAttr);
        }
      }
    };

    visit(file.program, false, false);
  }

  return {
    jsImports:
      config.quotes === "auto"
        ? (providedHints?.jsImports ?? detectedImports ?? "double")
        : config.quotes,
    jsStrings:
      config.quotes === "auto"
        ? (providedHints?.jsStrings ?? detectedStrings ?? "double")
        : config.quotes,
    jsxAttributes:
      config.jsxQuotes === "auto"
        ? (providedHints?.jsxAttributes ?? detectedJsxAttrs ?? "double")
        : config.jsxQuotes
  };
}

function keyRequiresQuotes(name: string): boolean {
  return !VALID_UNQUOTED_IDENTIFIER_RE.test(name);
}

function isQuotePropsEligible(prop: t.Node): prop is t.ObjectProperty | t.ObjectMethod {
  if (prop.type === "ObjectProperty") {
    return (
      !prop.computed &&
      !prop.shorthand &&
      (prop.key.type === "Identifier" || prop.key.type === "StringLiteral")
    );
  }
  if (prop.type === "ObjectMethod") {
    return (
      !prop.computed &&
      (prop.key.type === "Identifier" || prop.key.type === "StringLiteral")
    );
  }
  return false;
}

/**
 * Resolves the formatted key string for an ObjectExpression member according to quoteProps.
 * Returns undefined for nodes outside ObjectExpression key rewriting (shorthand, computed, numeric).
 */
export function resolveObjectPropertyKeyPrint(
  prop: t.Node,
  quoteProps: QuotePropsMode,
  siblings: readonly t.Node[],
  jsStringQuote: ResolvedSingleOrPreserve
): string | undefined {
  if (!isQuotePropsEligible(prop)) {
    return undefined;
  }

  const propKey = prop.key as t.Identifier | t.StringLiteral;
  const keyName = propKey.type === "Identifier" ? propKey.name : propKey.value;
  const rawKey =
    propKey.type === "StringLiteral"
      ? (propKey.extra as { raw?: string } | undefined)?.raw
      : undefined;

  const formatAsQuoted = (): string => {
    if (propKey.type === "StringLiteral") {
      return formatJsStringLiteral(rawKey, keyName, jsStringQuote);
    }
    const desiredChoice: QuoteChoice = jsStringQuote === "single" ? "single" : "double";
    const smart = chooseSmartQuote(keyName, desiredChoice);
    const quoteChar = smart === "single" ? "'" : '"';
    return `${quoteChar}${keyName}${quoteChar}`;
  };

  if (quoteProps === "preserve") {
    return propKey.type === "Identifier" ? keyName : formatAsQuoted();
  }

  if (quoteProps === "as-needed") {
    return keyRequiresQuotes(keyName) ? formatAsQuoted() : keyName;
  }

  // consistent
  const anyNeedsQuotes = siblings.some((sib) => {
    if (!isQuotePropsEligible(sib)) {
      return false;
    }
    const sibKey = sib.key as t.Identifier | t.StringLiteral;
    const name = sibKey.type === "Identifier" ? sibKey.name : sibKey.value;
    return keyRequiresQuotes(name);
  });

  return anyNeedsQuotes ? formatAsQuoted() : keyName;
}

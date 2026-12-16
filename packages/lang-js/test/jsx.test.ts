import { describe, expect, it } from "vitest";
import { BUILT_IN_DEFAULTS, detectEndOfLine, printDocToString, type ResolvedConfig } from "@the-zone-beautiful/core";
import { attachCommentsSingleOwner } from "../src/comments.js";
import { parseJsSource } from "../src/parser.js";
import { printAstToDoc } from "../src/printer/index.js";

function formatJsx(
  source: string,
  overrides: Partial<ResolvedConfig> = {},
  languageId: "javascriptreact" | "typescriptreact" = "javascriptreact"
): string {
  const config: ResolvedConfig = {
    ...BUILT_IN_DEFAULTS,
    ...overrides,
    lineBreaks: {
      ...BUILT_IN_DEFAULTS.lineBreaks,
      ...(overrides.lineBreaks ?? {})
    }
  };
  const parsed = parseJsSource(source, languageId);
  const { attachments, comments, totalCount } = attachCommentsSingleOwner(parsed.file);
  const { doc, printedCommentCount } = printAstToDoc(
    { file: parsed.file, comments, attachments, totalCount, usedLegacyDecorators: parsed.usedLegacyDecorators },
    source,
    config,
    languageId
  );
  expect(printedCommentCount).toBe(totalCount);
  return printDocToString(doc, config, detectEndOfLine(source));
}

describe("JSX / TSX printer & returnParentheses", () => {
  const motivatingInput = [
    'import styles from "./styles.module.css";',
    "",
    "export default function ProfileSection(props) {",
    "    return <div className={styles.wrapper}>",
    "        {props.children}",
    "        </div>;",
    "}",
    ""
  ].join("\n");

  it("preserves motivating multi-line JSX under default preserve mode with returnParentheses: auto", () => {
    expect(formatJsx(motivatingInput)).toBe(
      [
        'import styles from "./styles.module.css";',
        "",
        "export default function ProfileSection(props) {",
        "    return (",
        "        <div className={styles.wrapper}>",
        "            {props.children}",
        "        </div>",
        "    );",
        "}",
        ""
      ].join("\n")
    );
  });

  it("supports returnParentheses: omit-single-root and always", () => {
    expect(formatJsx(motivatingInput, { returnParentheses: "omit-single-root" })).toBe(
      [
        'import styles from "./styles.module.css";',
        "",
        "export default function ProfileSection(props) {",
        "    return <div className={styles.wrapper}>",
        "        {props.children}",
        "    </div>;",
        "}",
        ""
      ].join("\n")
    );

    const singleLine = "export default function f(props) {\n    return <div className={styles.wrapper}>{props.children}</div>;\n}\n";
    expect(formatJsx(singleLine, { returnParentheses: "auto" })).toBe(singleLine);
    expect(formatJsx(singleLine, { returnParentheses: "always" })).toBe(
      "export default function f(props) {\n    return (\n        <div className={styles.wrapper}>{props.children}</div>\n    );\n}\n"
    );
  });

  it("supports jsxElement collapse and expand modes", () => {
    expect(
      formatJsx(motivatingInput, {
        lineBreaks: { ...BUILT_IN_DEFAULTS.lineBreaks, jsxElement: "collapse" }
      })
    ).toBe(
      [
        'import styles from "./styles.module.css";',
        "",
        "export default function ProfileSection(props) {",
        "    return <div className={styles.wrapper}>{props.children}</div>;",
        "}",
        ""
      ].join("\n")
    );

    const single = "const el = <div><span>hi</span></div>;\n";
    expect(
      formatJsx(single, {
        lineBreaks: { ...BUILT_IN_DEFAULTS.lineBreaks, jsxElement: "expand" }
      })
    ).toBe("const el = <div>\n    <span>\n        hi\n    </span>\n</div>;\n");
  });

  it("handles jsxAttributes bounded span, bracketSameLine, singleAttributePerLine, jsxQuotes, fragments, and spread props", () => {
    // Attributes on same line with bracketSameLine: true must remain single-line under preserve
    const sameLineBracket = 'const a = <Button id="1" type="submit"\n/>;\n';
    expect(formatJsx(sameLineBracket, { bracketSameLine: true })).toBe(
      'const a = <Button id="1" type="submit" />;\n'
    );

    // Multi-line attributes preserved and respecting bracketSameLine + jsxQuotes
    const multiAttrs = "const b = <Input\n  id='x'\n  {...rest}\n  disabled\n/>;\n";
    expect(formatJsx(multiAttrs, { jsxQuotes: "double", bracketSameLine: false })).toBe(
      ['const b = <Input', '    id="x"', "    {...rest}", "    disabled", "/>;"].join("\n") + "\n"
    );
    expect(formatJsx(multiAttrs, { jsxQuotes: "single", bracketSameLine: true })).toBe(
      ['const b = <Input', "    id='x'", "    {...rest}", "    disabled />;"].join("\n") + "\n"
    );

    // singleAttributePerLine splits attributes that fit on one line once tag breaks
    const twoAttrsBroken = 'const c = <Tag\n  a="1" b="2"\n/>;\n';
    expect(formatJsx(twoAttrsBroken, { singleAttributePerLine: true })).toBe(
      ['const c = <Tag', '    a="1"', '    b="2"', "/>;"].join("\n") + "\n"
    );

    // JSX Fragment
    expect(formatJsx("const f = <>\n  <A />\n  <B />\n</>;\n")).toBe(
      "const f = <>\n    <A />\n    <B />\n</>;\n"
    );
  });

  it("preserves significant inline text whitespace and {/* tzone-ignore */} in JSX", () => {
    const inlineWs = "const p = <p><span>Hello </span><strong>World</strong></p>;\n";
    expect(formatJsx(inlineWs)).toBe(inlineWs);

    const ignored = [
      "const x = <div>",
      "    {/* tzone-ignore */}",
      "    <span   a='1'   b='2'>   keep   </span>",
      "</div>;",
      ""
    ].join("\n");
    expect(formatJsx(ignored)).toBe(ignored);
  });

  it("keeps inline text and expressions/elements on the same line with boundary spaces intact", () => {
    const buttonCounter = [
      "const el = <button onClick={setState1}>",
      "    Count is {state1}",
      "</button>;",
      ""
    ].join("\n");

    expect(formatJsx(buttonCounter)).toBe(buttonCounter);
    expect(formatJsx(formatJsx(buttonCounter))).toBe(buttonCounter);
    expect(
      formatJsx(buttonCounter, {
        lineBreaks: { ...BUILT_IN_DEFAULTS.lineBreaks, jsxElement: "expand" }
      })
    ).toBe(buttonCounter);
    expect(
      formatJsx(buttonCounter, {
        lineBreaks: { ...BUILT_IN_DEFAULTS.lineBreaks, jsxElement: "collapse" }
      })
    ).toBe("const el = <button onClick={setState1}>Count is {state1}</button>;\n");

    const trailingText = [
      "const el = <button onClick={setState1}>",
      "    {state1} clicks",
      "</button>;",
      ""
    ].join("\n");
    expect(formatJsx(trailingText)).toBe(trailingText);
    expect(formatJsx(formatJsx(trailingText))).toBe(trailingText);

    const mixedInline = [
      "const p = <p>",
      "    You clicked <strong>{count}</strong> times!",
      "</p>;",
      ""
    ].join("\n");
    expect(formatJsx(mixedInline)).toBe(mixedInline);
    expect(formatJsx(formatJsx(mixedInline))).toBe(mixedInline);

    const inlineSiblings = [
      "const d = <div>",
      "    <span>A</span> <span>B</span>",
      "</div>;",
      ""
    ].join("\n");
    expect(formatJsx(inlineSiblings)).toBe(inlineSiblings);

    const brokenTextAndTag = [
      "const d = <div>",
      "    Title",
      "    <span>Subtitle</span>",
      "</div>;",
      ""
    ].join("\n");
    expect(formatJsx(brokenTextAndTag)).toBe(brokenTextAndTag);
  });
});

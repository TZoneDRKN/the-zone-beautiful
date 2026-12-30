import { describe, expect, it } from "vitest";
import {
  align,
  concat,
  dedent,
  fill,
  group,
  hardline,
  ifBreak,
  indent,
  line,
  lineSuffix,
  lineSuffixBoundary,
  softline,
  trim,
  verbatim
} from "../src/doc/builders.js";
import { detectEndOfLine, printDocToString, type PrintOptions } from "../src/doc/printer.js";
import type { Doc } from "../src/doc/types.js";

const DEFAULT_OPTS: PrintOptions = {
  tabWidth: 4,
  useTabs: false,
  printWidth: 40,
  endOfLine: "lf",
  maxBlankLines: 1,
  trimTrailingWhitespace: true,
  insertFinalNewline: true
};

describe("Iterative Wadler-Lindig Doc IR printer", () => {
  it("keeps leading empty verbatim lines empty under initial indentation", () => {
    const doc = [verbatim("\nraw"), hardline, "next"];
    expect(printDocToString(doc, { ...DEFAULT_OPTS, initialIndentLevel: 1 }))
      .toBe("\nraw\n    next\n");
  });

  it("detects the line comment after a regular expression following return", () => {
    const doc = ["return /'/;", lineSuffix(" // keep"), lineSuffixBoundary, "}"];
    expect(printDocToString(doc, DEFAULT_OPTS)).toBe("return /'/; // keep\n}\n");
  });

  it("renders groups flat when fitting within printWidth and breaks when exceeding", () => {
    const doc = group(["(", indent([softline, "alpha,", line, "beta,", line, "gamma"]), softline, ")"]);
    expect(printDocToString(doc, { ...DEFAULT_OPTS, printWidth: 40 })).toBe("(alpha, beta, gamma)\n");
    expect(printDocToString(doc, { ...DEFAULT_OPTS, printWidth: 15 })).toBe(
      "(\n    alpha,\n    beta,\n    gamma\n)\n"
    );
  });

  it("evaluates GroupDoc.expandedStates sequentially until one fits", () => {
    const doc = group("fallback", {
      expandedStates: [
        ["fn(a, b, c)"],
        ["fn(", indent([hardline, "a, b,", hardline, "c"]), hardline, ")"],
        ["fn(", indent([hardline, "a,", hardline, "b,", hardline, "c"]), hardline, ")"]
      ]
    });
    expect(printDocToString(doc, { ...DEFAULT_OPTS, printWidth: 20 })).toBe("fn(a, b, c)\n");
    expect(printDocToString(doc, { ...DEFAULT_OPTS, printWidth: 10 })).toBe("fn(\n    a, b,\n    c\n)\n");
    expect(printDocToString(doc, { ...DEFAULT_OPTS, printWidth: 7 })).toBe("fn(\n    a,\n    b,\n    c\n)\n");
  });

  it("wraps FillDoc greedily in 3-part alternating lookahead", () => {
    const doc = fill(["one", line, "two", line, "three", line, "four"]);
    expect(printDocToString(doc, { ...DEFAULT_OPTS, printWidth: 10 })).toBe(
      "one two\nthree four\n"
    );
  });

  it("handles indent, dedent, and align under both spaces and useTabs: true", () => {
    const doc = concat([
      "root",
      indent([
        hardline,
        "level1",
        align("  ", [hardline, "aligned", dedent([hardline, "dedented-level1"])]),
        hardline,
        "still-level1"
      ])
    ]);

    expect(printDocToString(doc, { ...DEFAULT_OPTS, useTabs: true, tabWidth: 4 })).toBe(
      "root\n\tlevel1\n\t  aligned\n  dedented-level1\n\tstill-level1\n"
    );
    expect(printDocToString(doc, { ...DEFAULT_OPTS, useTabs: false, tabWidth: 2 })).toBe(
      "root\n  level1\n    aligned\n  dedented-level1\n  still-level1\n"
    );
  });

  it("resolves IfBreakDoc against explicit groupId across flat and break modes", () => {
    const outerId = Symbol("outer");
    const doc = group(
      [
        "outer(",
        indent([
          softline,
          group(["inner(", ifBreak("BIG", "small", { groupId: outerId }), ")"])
        ]),
        softline,
        ")"
      ],
      { id: outerId }
    );

    expect(printDocToString(doc, { ...DEFAULT_OPTS, printWidth: 40 })).toBe(
      "outer(inner(small))\n"
    );
    expect(printDocToString(doc, { ...DEFAULT_OPTS, printWidth: 12 })).toBe(
      "outer(\n    inner(BIG)\n)\n"
    );
  });

  it("accounts for lineSuffix width in fits() and flushes line-comment suffixes safely", () => {
    const doc = group([
      "const a = ",
      group(["[1, 2]", lineSuffix(" // trailing comment")]),
      lineSuffixBoundary,
      ";"
    ]);
    // "const a = [1, 2] // trailing comment" exceeds printWidth 24, so inner/outer group or lineSuffix flushes before ";"
    const narrow = printDocToString(doc, { ...DEFAULT_OPTS, printWidth: 24 });
    expect(narrow).toBe("const a = [1, 2] // trailing comment\n;\n");
  });

  it("clamps maxBlankLines and strips trailing whitespace while leaving VerbatimDoc untouched", () => {
    const doc = concat([
      "a   ",
      hardline,
      hardline,
      hardline,
      hardline,
      "b",
      hardline,
      verbatim("`line1  \n\n\nline2  `"),
      hardline,
      trim,
      "c"
    ]);

    expect(printDocToString(doc, { ...DEFAULT_OPTS, maxBlankLines: 1 })).toBe(
      "a\n\nb\n`line1  \n\n\nline2  `\nc\n"
    );
  });

  it("detects and normalizes CRLF/LF and insertFinalNewline", () => {
    expect(detectEndOfLine("a\r\nb\r\n")).toBe("\r\n");
    expect(detectEndOfLine("a\nb\n")).toBe("\n");
    expect(detectEndOfLine("single-line")).toBe("\n");

    const doc = concat(["a", hardline, "b"]);
    expect(printDocToString(doc, { ...DEFAULT_OPTS, endOfLine: "auto" }, "\r\n")).toBe("a\r\nb\r\n");
    expect(printDocToString(doc, { ...DEFAULT_OPTS, endOfLine: "crlf", insertFinalNewline: false })).toBe(
      "a\r\nb"
    );
  });

  it("handles 3,000 levels of nested groups and 500 levels of nested indents without stack overflow", () => {
    let groupDoc: Doc = "leaf";
    for (let i = 0; i < 3000; i++) {
      groupDoc = group(["(", softline, groupDoc, softline, ")"]);
    }
    const start = Date.now();
    const outGroups = printDocToString(groupDoc, { ...DEFAULT_OPTS, printWidth: 100 });
    expect(Date.now() - start).toBeLessThan(2000);
    expect(outGroups.length).toBeGreaterThan(6000);

    let indentDoc: Doc = "leaf";
    for (let i = 0; i < 500; i++) {
      indentDoc = group(["(", indent([softline, indentDoc]), softline, ")"]);
    }
    const outIndents = printDocToString(indentDoc, { ...DEFAULT_OPTS, printWidth: 100 });
    expect(outIndents.length).toBeGreaterThan(500000);
  });

  it("ignores // inside template literals in hasOpenLineComment and propagates breaks inside expandedStates", () => {
    const tplUrlDoc = concat([
      "const u = `https://example.com`;",
      lineSuffix(" /* block */"),
      lineSuffixBoundary,
      " const x = 1;"
    ]);
    expect(printDocToString(tplUrlDoc, { ...DEFAULT_OPTS, printWidth: 120 })).toBe(
      "const u = `https://example.com`; /* block */ const x = 1;\n"
    );

    const tplWithRealComment = concat([
      "const u = `https://${host}`;",
      lineSuffix(" // real"),
      lineSuffixBoundary,
      "const x = 1;"
    ]);
    expect(printDocToString(tplWithRealComment, { ...DEFAULT_OPTS, printWidth: 120 })).toBe(
      "const u = `https://${host}`; // real\nconst x = 1;\n"
    );

    const expandedWithInnerGroup = group("fallback", {
      expandedStates: [
        ["fn(a, b)"],
        [
          "fn(",
          indent([hardline, group(["x", ifBreak("1", "0"), hardline, "y"])]),
          hardline,
          ")"
        ]
      ]
    });
    expect(printDocToString(expandedWithInnerGroup, { ...DEFAULT_OPTS, printWidth: 20 })).toBe(
      "fn(a, b)\n"
    );
    expect(printDocToString(expandedWithInnerGroup, { ...DEFAULT_OPTS, printWidth: 5 })).toBe(
      "fn(\n    x1\n    y\n)\n"
    );
  });

  it("handles ifBreak breakContents, trimTrailingWhitespace: false, trim pos, expandedStateFits verbatim, regex in lineSuffixBoundary, verbatim tail spaces, and initialIndentLevel", () => {
    expect(
      printDocToString(group(["a", ifBreak(hardline, " "), "b"]), { ...DEFAULT_OPTS, printWidth: 80 })
    ).toBe("a b\n");

    expect(
      printDocToString(["// comment   ", hardline, "const x = 1;   "], {
        ...DEFAULT_OPTS,
        trimTrailingWhitespace: false
      })
    ).toBe("// comment   \nconst x = 1;   \n");

    expect(
      printDocToString(indent([hardline, trim, "a".repeat(74), group([line, "b".repeat(5)])]), {
        ...DEFAULT_OPTS,
        printWidth: 80
      })
    ).toBe(`${"a".repeat(74)} ${"b".repeat(5)}\n`);

    const expVerbatim = group("fallback", {
      expandedStates: [
        "a".repeat(90),
        ["p".repeat(40), verbatim("x".repeat(30)), "y".repeat(30)],
        "fits-third"
      ]
    });
    expect(printDocToString(expVerbatim, { ...DEFAULT_OPTS, printWidth: 80 })).toBe("fits-third\n");

    expect(
      printDocToString(["const r = /'/; ", lineSuffix("// comment"), lineSuffixBoundary, "const y = 1;"], {
        ...DEFAULT_OPTS,
        printWidth: 120
      })
    ).toBe("const r = /'/; // comment\nconst y = 1;\n");

    expect(printDocToString([verbatim("foo  "), " "], DEFAULT_OPTS)).toBe("foo  \n");

    expect(
      printDocToString(["const s = ", verbatim("`line1\nline2`"), ";"], {
        ...DEFAULT_OPTS,
        initialIndentLevel: 1,
        insertFinalNewline: false
      })
    ).toBe("    const s = `line1\nline2`;");
  });
});

describe("tabs in the initial indent", () => {
  it("count as tabWidth columns when fitting a line", () => {
    const doc = group(["aaaa", line, "bbbb"]);
    const options = { ...DEFAULT_OPTS, printWidth: 14, tabWidth: 4, useTabs: true, initialIndent: "\t\t" };
    expect(printDocToString(doc, options)).toBe("\t\taaaa\n\t\tbbbb\n");
  });
});

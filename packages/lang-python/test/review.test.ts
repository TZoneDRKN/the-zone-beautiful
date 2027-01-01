import { describe, expect, it } from "vitest";
import { format, lines, run } from "./helpers.js";

describe("python backslash before a blank line", () => {
  // The blank line ends the statement: what follows must not be taken into its block.
  it.each([
    ["a statement", ["if a:", "  x = 1 \\", "", "y = 2"], ["if a:", "    x = 1 \\", "", "y = 2"]],
    ["a call", ["if a:", "  x = 1 \\", "", "print(x)"], ["if a:", "    x = 1 \\", "", "print(x)"]],
    ["a definition", ["def f(): return 1 \\", "", "def g(): pass"], ["def f(): return 1 \\", "", "", "def g(): pass"]],
    ["an else", ["if a:", "  x = 1 \\", "", "else:", "  pass"], ["if a:", "    x = 1 \\", "", "else:", "    pass"]]
  ])("keeps %s where it was", async (_name, before, after) => {
    expect(await format(lines(...before))).toBe(lines(...after));
  });

  it("keeps the blank line when maxBlankLines is 0", async () => {
    expect(await format("x = 1 \\\n\ny = 2\n", { maxBlankLines: 0 })).toBe("x = 1 \\\n\ny = 2\n");
  });
});

describe("python code that is already PEP 8", () => {
  it.each([
    ["x[0, :]"],
    ["x[:, :, 1]"],
    ["x[..., ::2]"],
    ["x = df.iloc[1:, :]"],
    ["match x:\n    case -1:\n        pass\n    case -1.5 | -2:\n        pass"],
    ["match x:\n    case {'a': -1}:\n        pass\n    case P(x=-1):\n        pass"],
    ["match x:\n    case -1 + 2j:\n        pass\n    case 1 - 2j:\n        pass\n    case [1, -2]:\n        pass"]
  ])("stays as written: %s", async (source) => {
    expect(await format(source + "\n")).toBe(source + "\n");
  });

  it("spaces a complex number pattern", async () => {
    expect(await format("match x:\n    case - 1+2j:\n        pass\n    case 1-2j:\n        pass\n")).toContain(
      "case -1 + 2j:"
    );
  });
});

describe("python half-typed code", () => {
  it.each([
    ["a function holding only a comment", "def f(a):\n    # TODO\n\ndef g():\n    return 1\n", 1],
    ["a condition with an unindented comment", "x = 1\nif x:\n# c\n", 2],
    ["a class with only a comment", "class A:\n  # todo\n", 1],
    ["a header at the end of the file", "def f():\n", 1],
    ["an assignment without its value", "a = 1\nb = \nc = 3\n", 2],
    ["an operator without its right side", "a = b +\nc\n", 1]
  ])("refuses %s", async (_name, source, line) => {
    expect(await run(source)).toMatchObject({ ok: false, formatted: source, error: { code: "PARSE_ERROR", line } });
  });

  it("still accepts statements that end in punctuation", async () => {
    await format("from os import *\nx = 1,\ny = ...\n");
  });
});

describe("python characters that must survive", () => {
  it("formats a valid file holding the replacement character", async () => {
    expect(await format('x="\ufffd"\n')).toBe('x = "\ufffd"\n');
  });

  it.each([["\u00a0"], ["\u000b"]])("keeps %j at the end of a comment", async (ch) => {
    expect(await format(`x=1  # a${ch}\n`)).toBe(`x = 1  # a${ch}\n`);
  });

  it.each([
    ["before a definition", "x=1\n\f\ndef f():\n    pass\n", "x = 1\n\n\f\ndef f():\n    pass\n"],
    ["between methods", "class A:\n    x = 1\n\f\n    def f(self):\n        pass\n", null],
    ["before a definition on its own line", "x = 1\n\n\n\fclass A:\n    pass\n", "x = 1\n\n\f\nclass A:\n    pass\n"],
    ["at the start of the file", "\f\nx = 1\n", null],
    ["at the end of the file", "x = 1\n\f\n", null],
    ["inside an ignored range", "# tzone-ignore-start\na=1\n\f\nb=2\n# tzone-ignore-end\n", null]
  ])("keeps a form feed %s", async (_name, source, expected) => {
    const once = await format(source);
    expect(once).toBe(expected ?? source);
    expect(await format(once)).toBe(once);
  });
});

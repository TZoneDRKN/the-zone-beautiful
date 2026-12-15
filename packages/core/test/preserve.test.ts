import { describe, expect, it } from "vitest";
import { concat, hardline, line, softline, verbatim } from "../src/doc/builders.js";
import { hasLineBreakBetween, preserveBreak, preserveGroup } from "../src/doc/preserve.js";

describe("Doc IR builders & preserveBreak primitives", () => {
  it("detects LF and CRLF line breaks within valid offsets and rejects invalid bounds", () => {
    expect(hasLineBreakBetween("a\nb", 0, 3)).toBe(true);
    expect(hasLineBreakBetween("a\r\nb", 0, 4)).toBe(true);
    expect(hasLineBreakBetween("a b", 0, 3)).toBe(false);
    expect(hasLineBreakBetween("a\nb", -1, 2)).toBe(false);
    expect(hasLineBreakBetween("a\nb", 2, 2)).toBe(false);
    expect(hasLineBreakBetween("a\nb", 5, 2)).toBe(false);
    expect(hasLineBreakBetween("a\nb", 0, 10)).toBe(false);
  });

  it("resolves preserveBreak across preserve, collapse, and expand modes", () => {
    expect(preserveBreak("preserve", true, softline)).toEqual(hardline);
    expect(preserveBreak("preserve", false, line)).toEqual(line);
    expect(preserveBreak("collapse", true, softline)).toEqual(softline);
    expect(preserveBreak("expand", false, softline)).toEqual(hardline);
  });

  it("sets shouldBreak accurately on preserveGroup", () => {
    const id = Symbol("test-group");
    const preserved = preserveGroup("preserve", true, ["x"], { id });
    expect(preserved.type).toBe("group");
    expect(preserved.shouldBreak).toBe(true);
    expect(preserved.id).toBe(id);

    const flat = preserveGroup("preserve", false, ["x"]);
    expect(flat.shouldBreak).toBe(false);

    const collapsed = preserveGroup("collapse", true, ["x"]);
    expect(collapsed.shouldBreak).toBe(false);

    const expanded = preserveGroup("expand", false, ["x"]);
    expect(expanded.shouldBreak).toBe(true);
  });

  it("flattens nested arrays and merges adjacent strings in concat", () => {
    expect(concat(["a", ["b", "c"], "d"])).toEqual(["abcd"]);
    expect(concat(["a", line, ["b", "c"], "d"])).toEqual(["a", line, "bcd"]);
    expect(concat([])).toEqual([]);
  });

  it("constructs VerbatimDoc cleanly", () => {
    expect(verbatim("raw\n\n  text")).toEqual({
      type: "verbatim",
      text: "raw\n\n  text"
    });
  });
});

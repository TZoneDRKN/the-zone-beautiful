import { describe, expect, it } from "vitest";
import { applyLineEdits, computeLineEdits } from "../src/diff/textEdits.js";

describe("Minimal-diff line-granular LineEdit engine", () => {
  it("returns zero edits when original and formatted are identical", () => {
    const code = "const a = 1;\nconst b = 2;\n";
    expect(computeLineEdits(code, code)).toEqual([]);
  });

  it("emits only 2 minimal edits on a 500-line file with 2 changed lines", () => {
    const origLines = Array.from({ length: 500 }, (_, i) => `const v${i} = ${i};`);
    const fmtLines = [...origLines];
    fmtLines[12] = "const v12 =   12;".replace("   ", " ");
    origLines[12] = "  const v12 = 12;";
    origLines[410] = "   const v410 = 410;";

    const orig = origLines.join("\n") + "\n";
    const fmt = fmtLines.join("\n") + "\n";

    const edits = computeLineEdits(orig, fmt);
    expect(edits).toHaveLength(2);
    expect(edits[0]?.startLine).toBe(12);
    expect(edits[0]?.endLine).toBe(12);
    expect(edits[1]?.startLine).toBe(410);
    expect(edits[1]?.endLine).toBe(410);
    expect(applyLineEdits(orig, edits)).toBe(fmt);
  });

  it("handles adding and removing EOF trailing newlines within valid 0-based line bounds", () => {
    const withoutEol = "a\nb";
    const withEol = "a\nb\n";

    const addEdits = computeLineEdits(withoutEol, withEol);
    expect(addEdits.length).toBeGreaterThan(0);
    for (const e of addEdits) {
      expect(e.endLine).toBeLessThanOrEqual(1);
    }
    expect(addEdits[0]?.endLine).toBe(1);
    expect(addEdits[0]?.endChar).toBe(1);
    expect(applyLineEdits(withoutEol, addEdits)).toBe(withEol);

    const removeEdits = computeLineEdits(withEol, withoutEol);
    for (const e of removeEdits) {
      expect(e.endLine).toBeLessThanOrEqual(2);
    }
    expect(applyLineEdits(withEol, removeEdits)).toBe(withoutEol);
  });

  it("round-trips CRLF edits, CRLF->LF transitions, empty files, and standalone CR", () => {
    const cases: Array<[string, string]> = [
      ["", "x\n"],
      ["x\n", ""],
      ["line1\r\n  line2\r\nline3\r\n", "line1\r\nline2\r\nline3\r\n"],
      ["line1\r\nline2\r\n", "line1\nline2\n"],
      ["a\rb\nc\n", "a\rb\nd\n"],
      ["only-one-line", "only-one-line-updated"]
    ];

    for (const [orig, fmt] of cases) {
      const edits = computeLineEdits(orig, fmt);
      expect(applyLineEdits(orig, edits)).toBe(fmt);
    }
  });

  it("handles EOF pure deletions, LF->CRLF transitions without dangling CR, and full round-trip matrix", () => {
    const lfToCrlf = computeLineEdits("a\nb\n", "a\r\nb\r\n");
    expect(lfToCrlf.some((e) => e.newText.endsWith("\r"))).toBe(false);
    expect(applyLineEdits("a\nb\n", lfToCrlf)).toBe("a\r\nb\r\n");

    const samples = [
      "",
      "\n",
      "a",
      "a\n",
      "a\n\n",
      "a\nb",
      "a\nb\n",
      "a\nb\nc\n",
      "\na\n",
      "a\r\n",
      "a\r\nb\r\n",
      "a\r\nb\r\n\r\n"
    ];

    for (const orig of samples) {
      for (const fmt of samples) {
        const edits = computeLineEdits(orig, fmt);
        expect(applyLineEdits(orig, edits)).toBe(fmt);
      }
    }
  });
});

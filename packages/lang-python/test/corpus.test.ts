import { describe, expect, it } from "vitest";
import { format, lines } from "./helpers.js";

// Cases found by formatting the Python standard library.
describe("python real-world code", () => {
  it.each([
    ["before a string", ["assert a, \\", "    'x'"], ["assert a, \\", "    'x'"]],
    ["in a condition", ["if a and \\", "   'b' not in m:", "  pass"], ["if a and \\", "   'b' not in m:", "    pass"]],
    ["after an assignment", ["A.__doc__ = \\", '    """doc"""'], ["A.__doc__ = \\", '    """doc"""']]
  ])("keeps a backslash %s", async (_name, before, after) => {
    expect(await format(lines(...before))).toBe(lines(...after));
  });

  // A trailing comment carried on to the next line, far to the right, right after a block opens.
  it("keeps a far-right comment inside the block it opens", async () => {
    const source = lines("class A:", "  def f(self):  # why", "                   # more", "    return 1");
    expect(await format(source)).toBe(lines("class A:", "    def f(self):  # why", "        # more", "        return 1"));
  });
});

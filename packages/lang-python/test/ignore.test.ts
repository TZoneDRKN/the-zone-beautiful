import { describe, expect, it } from "vitest";
import { format, lines } from "./helpers.js";

describe("python tzone-ignore", () => {
  it.each([
    ["next statement", ["# tzone-ignore", "m = [1,0,", "     0,1]", "y=2"], ["# tzone-ignore", "m = [1,0,", "     0,1]", "y = 2"]],
    ["nested block", ["# tzone-ignore", "if a:", "  x=1", "y=2"], ["# tzone-ignore", "if a:", "    x=1", "y = 2"]],
    [
      "every branch of the statement",
      ["# tzone-ignore", "if a:", "  x=1", "else:", "  x=2", "y=3"],
      ["# tzone-ignore", "if a:", "    x=1", "else:", "    x=2", "y = 3"]
    ],
    [
      "a decorated definition",
      ["# tzone-ignore", "@d( 1 )", "def f( ):", "  x=1", "y=2"],
      ["# tzone-ignore", "@d( 1 )", "def f( ):", "    x=1", "", "", "y = 2"]
    ],
    [
      "blank lines inside",
      ["# tzone-ignore", "if a:", "  x=1", "", "", "", "  y=2"],
      ["# tzone-ignore", "if a:", "    x=1", "", "", "", "    y=2"]
    ],
    [
      "range",
      ["# tzone-ignore-start", "a=1", "b=2", "# tzone-ignore-end", "c=3"],
      ["# tzone-ignore-start", "a=1", "b=2", "# tzone-ignore-end", "c = 3"]
    ]
  ])("%s", async (_name, before, after) => {
    expect(await format(lines(...before))).toBe(lines(...after));
  });
});

import { describe, expect, it } from "vitest";
import { format, lines, run } from "./helpers.js";

describe("python indentation", () => {
  it("gives each block level one unit", async () => {
    const source = lines("for a in b:", "  if a:", "        pass", "  else:", "        pass");
    expect(await format(source)).toBe(lines("for a in b:", "    if a:", "        pass", "    else:", "        pass"));
    expect(await format(source, { useTabs: true })).toBe(
      lines("for a in b:", "\tif a:", "\t\tpass", "\telse:", "\t\tpass")
    );
  });

  it("places comments by the code around them", async () => {
    const source = lines("if a:", "  x = 1", "      # deeper", "  # same", "# outer", "y = 2");
    expect(await format(source)).toBe(lines("if a:", "    x = 1", "    # deeper", "    # same", "# outer", "y = 2"));
  });

  it.each([
    ["tabs against spaces", "if x:\n\tif y:\n        pass\n"],
    ["a level that matches none", "if x:\n        a = 1\n    b = 2\n"],
    ["an indent nothing opened", "a = 1\n  b = 2\n"],
    ["a zero-width space between tokens", "x =\u200b 1\n"],
    ["old Mac line endings", "a = 1\rb = 2\r"]
  ])("refuses %s", async (_name, source) => {
    expect(await run(source)).toMatchObject({ ok: false, formatted: source });
  });

  it("keeps multi-line strings byte for byte", async () => {
    const source = 'if a:\r\n  s = """\r\nkeep   \r\n\r\n\r\n\r\n  def x( ):\r\n"""\r\n';
    expect(await format(source)).toBe('if a:\r\n    s = """\r\nkeep   \r\n\r\n\r\n\r\n  def x( ):\r\n"""\r\n');
  });

  it("trims trailing whitespace only when asked", async () => {
    expect(await format("a = 1   \n# c  \n")).toBe("a = 1\n# c\n");
    expect(await format("a = 1   \n", { trimTrailingWhitespace: false })).toBe("a = 1   \n");
  });

  it.each([[""], ["# only\n"], ["\n\n\n"], ["x = 1\n\f\ny = 2\n"], ["\ufeffx = 1\n"]])("survives %j", async (source) => {
    await format(source);
  });
});

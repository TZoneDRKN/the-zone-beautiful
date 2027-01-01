import { describe, expect, it } from "vitest";
import { format, lines } from "./helpers.js";

describe("python continuation lines", () => {
  it.each([
    ["hanging", ["x = [", "  1,", "      2", "    ]"], ["x = [", "    1,", "    2", "]"]],
    ["nested", ["x = {", "'a': [", "1,", "],", "}"], ["x = {", "    'a': [", "        1,", "    ],", "}"]],
    ["aligned", ["data=read(path,", "      strict = strict)"], ["data = read(path,", "            strict=strict)"]],
    ["header", ["def f(", "    a,", "    b):", "    pass"], ["def f(", "        a,", "        b):", "    pass"]],
    ["closed header", ["def f(", "  a,", "):", "    pass"], ["def f(", "    a,", "):", "    pass"]],
    ["backslash", ["if a:", "  x = 1 + \\", "        2"], ["if a:", "    x = 1 + \\", "          2"]],
    ["two brackets on one line", ["f({", "  'a': 1,", "  })"], ["f({", "    'a': 1,", "})"]],
    ["an argument after a hanging one", ["f(a, [", "1,", "], b,", "c)"], ["f(a, [", "    1,", "], b,", "    c)"]],
    ["a comment inside brackets", ["x = [", "# one", "  1,", "", "  # two", "]"], ["x = [", "    # one", "    1,", "", "    # two", "]"]],
    ["an aligned header", ["if (a and", "    b):", "    pass"], ["if (a and", "        b):", "    pass"]],
    ["alignment after a multi-line string", ['f("""x', 'y""", g(a,', "b))"], ['f("""x', 'y""", g(a,', "        b))"]],
    ["a backslash after a bracket", ["x = f( \\", "a,", "b)"], ["x = f( \\", "    a,", "    b)"]],
    ["a comment after a hanging bracket", ["x = [  # ids", "1]"], ["x = [  # ids", "    1]"]]
  ])("%s", async (_name, before, after) => {
    expect(await format(lines(...before))).toBe(lines(...after));
  });

  it("aligns with spaces after tabs", async () => {
    const source = lines("if a:", "    x = f(b,", "c)");
    expect(await format(source, { useTabs: true })).toBe(lines("if a:", "\tx = f(b,", "\t      c)"));
  });
});

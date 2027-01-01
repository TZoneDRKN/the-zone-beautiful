import { describe, expect, it } from "vitest";
import { format, lines } from "./helpers.js";

describe("python blank lines", () => {
  it("surrounds definitions as PEP 8 asks", async () => {
    const source = lines("import os", "def a():", "  pass", "class B:", "  x = 1", "  def c(self):", "    pass",
      "  def d(self):", "    pass", "y = 2");
    expect(await format(source)).toBe(lines("import os", "", "", "def a():", "    pass", "", "", "class B:", "    x = 1", "",
      "    def c(self):", "        pass", "", "    def d(self):", "        pass", "", "", "y = 2"));
  });

  it.each([
    ["collapses extras", "a = 1\n\n\n\n\ndef f(): pass\n", "a = 1\n\n\ndef f(): pass\n"],
    ["keeps comments and decorators attached", "a = 1\n# f\n@d\ndef f(): pass\n", "a = 1\n\n\n# f\n@d\ndef f(): pass\n"],
    ["closes the gap under a decorator", "@d\n\n# why\n\ndef f(): pass\n", "@d\n# why\ndef f(): pass\n"],
    ["treats a detached comment as code", "a = 1\n# s\n\ndef f(): pass\n", "a = 1\n# s\n\n\ndef f(): pass\n"],
    [
      "counts a comment after a body as what follows it",
      "def f():\n    pass\n# s\n\ndef g(): pass\n",
      "def f():\n    pass\n\n\n# s\n\n\ndef g(): pass\n"
    ],
    ["handles async definitions", "a = 1\nasync def f(): pass\nb = 2\n", "a = 1\n\n\nasync def f(): pass\n\n\nb = 2\n"],
    ["leaves overloads together", "def a(x: int) -> int: ...\ndef a(x: str) -> str: ...\n", "def a(x: int) -> int: ...\ndef a(x: str) -> str: ...\n"],
    [
      "leaves decorated overloads together",
      "@overload\ndef a(x: int) -> int: ...\n@overload\ndef a(x: str) -> str: ...\ndef a(x):\n    return x\n",
      "@overload\ndef a(x: int) -> int: ...\n@overload\ndef a(x: str) -> str: ...\n\n\ndef a(x):\n    return x\n"
    ],
    ["leaves nested functions alone", "def f():\n    x = 1\n    def g():\n        pass\n    return g\n", "def f():\n    x = 1\n    def g():\n        pass\n    return g\n"],
    ["clamps elsewhere", "a = 1\n\n\n\nb = 2\n", "a = 1\n\nb = 2\n"],
    ["drops a blank at a block start", "if a:\n\n    b = 1\n", "if a:\n    b = 1\n"],
    ["keeps one after a class header", "class A:\n\n    x = 1\n", "class A:\n\n    x = 1\n"],
    ["keeps one before a first method", "class A:\n\n\n    def f(self):\n        pass\n", "class A:\n\n    def f(self):\n        pass\n"]
  ])("%s", async (_name, before, after) => {
    expect(await format(before)).toBe(after);
  });

  it("holds two lines even when maxBlankLines is 0", async () => {
    expect(await format("a = 1\n\nb = 2\ndef f(): pass\n", { maxBlankLines: 0 })).toBe("a = 1\nb = 2\n\n\ndef f(): pass\n");
  });

  it("never inserts into a stub file", async () => {
    const source = "class A:\n    x: int\n    def f(self) -> None: ...\ndef g() -> None:\n    ...\n";
    expect(await format(source, {}, "a.pyi")).toBe(source);
    expect(await format("def a(): ...\n\n\n\n\ndef b(): ...\n", {}, "a.pyi")).toBe("def a(): ...\n\n\ndef b(): ...\n");
  });
});

import { describe, expect, it } from "vitest";
import { run } from "./helpers.js";

describe("python parser", () => {
  it("loads the grammar and accepts valid code", async () => {
    expect(await run("x = 1\n")).toMatchObject({ ok: true, formatted: "x = 1\n" });
  });

  it("refuses broken code and names the line", async () => {
    const source = "x = 1\ndef f(:\n    pass\n";
    expect(await run(source)).toMatchObject({
      ok: false,
      formatted: source,
      error: { code: "PARSE_ERROR", line: 2 }
    });
  });
});

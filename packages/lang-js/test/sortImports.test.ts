import { describe, expect, it } from "vitest";
import {
  BUILT_IN_DEFAULTS,
  formatDocument,
  FormatterRegistry,
  type ResolvedConfig
} from "@the-zone-beautiful/core";
import { jsLanguagePlugin } from "../src/index.js";

const registry = new FormatterRegistry();
registry.register(jsLanguagePlugin);

/** Formats twice and checks the second pass changes nothing. */
async function format(source: string, overrides: Partial<ResolvedConfig> = {}): Promise<string> {
  const run = (code: string) =>
    formatDocument(registry, {
      source: code,
      filePath: "test.ts",
      config: { ...BUILT_IN_DEFAULTS, sortImports: true, ...overrides }
    });
  const first = await run(source);
  if (!first.ok) {
    throw new Error(`${first.error.code}: ${first.error.message}`);
  }
  const second = await run(first.formatted);
  expect(second.ok && second.formatted).toBe(first.formatted);
  return first.formatted;
}

const lines = (...rows: string[]): string => rows.join("\n") + "\n";

describe("sortImports", () => {
  it("is off by default", async () => {
    const source = lines('import b from "b";', 'import a from "a";');
    expect(await format(source, { sortImports: BUILT_IN_DEFAULTS.sortImports })).toBe(source);
  });

  it("groups packages before project imports and sorts by path and by name", async () => {
    const source = lines(
      'import { zeta, Alpha, beta } from "./local";',
      'import React from "react";',
      'import util from "../util";',
      'import { x } from "@/x";',
      'import s from "@scope/pkg";',
      'import h from "#internal";',
      'import fs from "node:fs";'
    );
    expect(await format(source)).toBe(
      lines(
        'import s from "@scope/pkg";',
        'import fs from "node:fs";',
        'import React from "react";',
        "",
        'import h from "#internal";',
        'import util from "../util";',
        'import { Alpha, beta, zeta } from "./local";',
        'import { x } from "@/x";'
      )
    );
  });

  it("never moves a side-effect import or sorts across it", async () => {
    const source = lines(
      'import z from "z";',
      'import y from "y";',
      'import "./polyfill";',
      'import b from "b";',
      'import {} from "c";',
      'import a from "a";'
    );
    expect(await format(source)).toBe(
      lines(
        'import y from "y";',
        'import z from "z";',
        'import "./polyfill";',
        'import b from "b";',
        'import {} from "c";',
        'import a from "a";'
      )
    );
  });

  it("keeps the file header and directive on top and moves comments with their import", async () => {
    const source = lines(
      '"use client";',
      "// Copyright header",
      "",
      "// about z",
      'import z from "z"; // z note',
      "/* about a */",
      'import a from "a";',
      "",
      "const x = 1;"
    );
    expect(await format(source)).toBe(
      lines(
        '"use client";',
        "// Copyright header",
        "",
        "/* about a */",
        'import a from "a";',
        "// about z",
        'import z from "z"; // z note',
        "",
        "const x = 1;"
      )
    );
  });

  it.each([
    "// @ts-check",
    '/// <reference types="node" />',
    "/* eslint-disable no-console */",
    "/** @jsxImportSource preact */"
  ])("keeps the file pragma %s on top even without a blank line", async (pragma) => {
    expect(await format(lines(pragma, 'import b from "b";', 'import a from "a";'))).toBe(
      lines(pragma, 'import a from "a";', 'import b from "b";')
    );
  });

  it("moves a next-line directive with its import", async () => {
    const source = lines('import b from "b";', "// @ts-ignore", 'import a from "a";');
    expect(await format(source)).toBe(lines("// @ts-ignore", 'import a from "a";', 'import b from "b";'));
  });

  it("starts a new block at a comment separated by a blank line", async () => {
    const source = lines(
      'import d from "d";',
      'import c from "c";',
      "",
      "// styles",
      "",
      'import b from "b";',
      'import a from "a";'
    );
    expect(await format(source)).toBe(
      lines(
        'import c from "c";',
        'import d from "d";',
        "",
        "// styles",
        "",
        'import a from "a";',
        'import b from "b";'
      )
    );
  });

  it("leaves a comment at the end of the file there", async () => {
    const source = lines('import b from "b";', 'import a from "a";', "// end");
    expect(await format(source)).toBe(lines('import a from "a";', 'import b from "b";', "// end"));
  });

  it("does not move an ignored import or sort across it", async () => {
    const source = lines(
      'import d from "d";',
      'import c from "c";',
      "// tzone-ignore",
      'import  b  from "b";',
      'import a from "a";',
      "// tzone-ignore-start",
      'import  y  from "y";',
      'import  x  from "x";',
      "// tzone-ignore-end",
      'import f from "f";',
      'import e from "e";'
    );
    expect(await format(source)).toBe(
      lines(
        'import c from "c";',
        'import d from "d";',
        "// tzone-ignore",
        'import  b  from "b";',
        'import a from "a";',
        "// tzone-ignore-start",
        'import  y  from "y";',
        'import  x  from "x";',
        "// tzone-ignore-end",
        'import e from "e";',
        'import f from "f";'
      )
    );
  });

  it("sorts names in a multi-line import without losing its layout or comments", async () => {
    const source = lines(
      "import {",
      "  c, // third",
      "  // first",
      "  a,",
      "  type B,",
      '} from "m";'
    );
    expect(await format(source)).toBe(
      lines("import {", "    // first", "    a,", "    type B,", "    c, // third", '} from "m";')
    );
  });

  it("works without semicolons and with no blank lines allowed", async () => {
    const source = lines('import b from "./b"', 'import a from "a"', "[1].map(String)");
    expect(await format(source, { semicolons: "remove", maxBlankLines: 0 })).toBe(
      lines('import a from "a"', 'import b from "./b"', ";[1].map(String)")
    );
    const header = lines("// header", "", 'import b from "b"', 'import a from "a"');
    expect(await format(header, { maxBlankLines: 0 })).toBe(
      lines("// header", 'import a from "a";', 'import b from "b";')
    );
  });

  it("keeps the semicolon at the end of the block when preserving semicolons", async () => {
    const source = lines('import b from "b"', 'import a from "a";', "[1].map(String);");
    expect(await format(source, { semicolons: "preserve" })).toBe(
      lines('import a from "a";', 'import b from "b";', "[1].map(String);")
    );
  });
});

describe("blank lines after a comment", () => {
  it.each([
    lines("// header", "", 'import a from "a";'),
    lines('"use client";', "// about", "", "const x = 1;"),
    lines("const x = 1;", "// section", "", "const y = 2;"),
    lines("// one", "", "// two", "const y = 2;"),
    lines("/* block */", "", "function f() {}"),
    lines("class A {", "    // section", "", "    m() {}", "}"),
    lines("const o = {", "    // section", "", "    a: 1,", "};"),
    lines("interface I {", "    // section", "", "    a: string;", "}")
  ])("are kept (%j)", async (source) => {
    expect(await format(source, { sortImports: false })).toBe(source);
  });

  it("are limited by maxBlankLines", async () => {
    const source = lines("// header", "", "", "", "const x = 1;");
    expect(await format(source, { sortImports: false })).toBe(lines("// header", "", "const x = 1;"));
    expect(await format(source, { sortImports: false, maxBlankLines: 0 })).toBe(
      lines("// header", "const x = 1;")
    );
  });
});

describe("sortImportsPastStyles", () => {
  const past = { sortImportsPastStyles: true };

  it("does nothing by default", async () => {
    const source = lines('import b from "./b";', 'import "./styles.css";', 'import React from "react";');
    expect(await format(source)).toBe(source);
  });

  it("does nothing without sortImports", async () => {
    const source = lines('import b from "./b";', 'import "./styles.css";', 'import React from "react";');
    expect(await format(source, { ...past, sortImports: false })).toBe(source);
  });

  it("sorts packages past styles and keeps project files on their side", async () => {
    const source = lines(
      'import z from "./z";',
      'import y from "./y";',
      'import "./global.css";',
      'import Zed from "./Zed";',
      'import Abc from "./Abc";',
      'import React from "react";'
    );
    expect(await format(source, past)).toBe(
      lines(
        'import React from "react";',
        "",
        'import y from "./y";',
        'import z from "./z";',
        'import "./global.css";',
        'import Abc from "./Abc";',
        'import Zed from "./Zed";'
      )
    );
  });

  it("keeps the order of styles, including those from packages and other style languages", async () => {
    const source = lines(
      '// theme',
      'import "./theme.scss";',
      'import "bootstrap/dist/css/bootstrap.css";',
      'import "./a.less";',
      'import "./b.sass";',
      'import a from "a";'
    );
    expect(await format(source, past)).toBe(
      lines(
        'import a from "a";',
        "",
        "// theme",
        'import "./theme.scss";',
        'import "bootstrap/dist/css/bootstrap.css";',
        'import "./a.less";',
        'import "./b.sass";'
      )
    );
  });

  it("leaves other side-effect imports and ignored styles as barriers", async () => {
    const source = lines(
      'import b from "b";',
      'import "reflect-metadata";',
      'import a from "a";',
      "// tzone-ignore",
      'import "./kept.css";',
      'import c from "c";'
    );
    expect(await format(source, past)).toBe(source);
  });
});

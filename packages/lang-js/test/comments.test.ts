import { describe, expect, it } from "vitest";
import { attachCommentsSingleOwner, CommentTracker } from "../src/comments.js";
import { collectIgnoreRanges, isNodeIgnored } from "../src/ignore.js";
import { parseJsSource } from "../src/parser.js";

describe("Single-owner comment attachment & tzone-ignore scanner", () => {
  it("assigns every comment to exactly one owner and tracks printed IDs", () => {
    const { file } = parseJsSource(
      `// leading\nconst a = 1; // eol\n/* before-b */\nconst b = 2;`,
      "javascript"
    );
    const { attachments, totalCount } = attachCommentsSingleOwner(file);
    expect(totalCount).toBe(3);

    const stmts = file.program.body;
    const declA = stmts[0]!;
    const declB = stmts[1]!;

    expect(attachments.leading.get(declA)?.map((c) => c.value.trim())).toEqual(["leading"]);
    expect(attachments.trailing.get(declA)?.map((c) => c.value.trim())).toEqual(["eol"]);
    expect(attachments.leading.get(declB)?.map((c) => c.value.trim())).toEqual(["before-b"]);

    const tracker = new CommentTracker(totalCount);
    tracker.markPrinted(0);
    expect(() => tracker.markPrinted(0)).toThrow();
    tracker.markPrinted(1);
    tracker.markPrinted(2);
    expect(tracker.assertAllPrinted()).toBe(3);
  });

  it("uses ast.tokens so comments after punctuation attach to the following node", () => {
    const callAst = parseJsSource(`foo(a, /* arg-b */ b);`, "javascript").file;
    const callAttachments = attachCommentsSingleOwner(callAst).attachments;
    const callStmt = callAst.program.body[0]!;
    if (callStmt.type === "ExpressionStatement" && callStmt.expression.type === "CallExpression") {
      const argA = callStmt.expression.arguments[0]!;
      const argB = callStmt.expression.arguments[1]!;
      expect(callAttachments.trailing.get(argA)).toBeUndefined();
      expect(callAttachments.leading.get(argB)?.map((c) => c.value.trim())).toEqual(["arg-b"]);
    } else {
      throw new Error("Unexpected AST shape");
    }

    const condAst = parseJsSource(`const x = cond ? /* then */ a : b;`, "javascript").file;
    const condAttachments = attachCommentsSingleOwner(condAst).attachments;
    const varDecl = condAst.program.body[0]!;
    if (
      varDecl.type === "VariableDeclaration" &&
      varDecl.declarations[0]?.init?.type === "ConditionalExpression"
    ) {
      const consequent = varDecl.declarations[0].init.consequent;
      expect(condAttachments.leading.get(consequent)?.map((c) => c.value.trim())).toEqual([
        "then"
      ]);
    } else {
      throw new Error("Unexpected conditional AST shape");
    }
  });

  it("attaches dangling comments inside empty containers and bare statements", () => {
    const code = [
      "const obj = { /* empty-obj */ };",
      "const arr = [ /* empty-arr */ ];",
      "class Empty { /* empty-class */ }",
      'import { /* empty-imp */ } from "x";',
      "function f() { return /* bare-ret */; }"
    ].join("\n");

    const { file } = parseJsSource(code, "javascript");
    const { attachments, totalCount } = attachCommentsSingleOwner(file);
    expect(totalCount).toBe(5);

    let danglingFound = 0;
    const seen = new Set<number>();
    const visit = (node: unknown) => {
      if (!node || typeof node !== "object") return;
      if (Array.isArray(node)) {
        node.forEach(visit);
        return;
      }
      const rec = node as Record<string, unknown>;
      if (typeof rec["type"] === "string") {
        const d = attachments.dangling.get(rec as never);
        if (d) {
          danglingFound += d.length;
          d.forEach((c) => seen.add(c.id));
        }
      }
      for (const [k, v] of Object.entries(rec)) {
        if (k === "tokens" || k === "comments" || k === "loc") continue;
        visit(v);
      }
    };
    visit(file.program);

    expect(danglingFound).toBe(5);
    expect(seen.size).toBe(5);
  });

  it("detects tzone-ignore directives and tzone-ignore-start/end ranges", () => {
    const code = [
      "// tzone-ignore",
      "const raw1 =   1;",
      "// tzone-ignore-start",
      "const raw2 =   2; // inside",
      "const raw3 =   3;",
      "// tzone-ignore-end",
      "const formatted = 4;"
    ].join("\n");

    const { file } = parseJsSource(code, "javascript");
    const { attachments } = attachCommentsSingleOwner(file);
    const body = file.program.body;

    expect(isNodeIgnored(body[0]!, attachments)).toBe(true);
    expect(isNodeIgnored(body[3]!, attachments)).toBe(false);

    const ranges = collectIgnoreRanges(file.comments ?? [], body);
    expect(ranges).toHaveLength(1);
    expect(ranges[0]!.startIndex).toBe(1);
    expect(ranges[0]!.endIndex).toBe(2);
  });
});

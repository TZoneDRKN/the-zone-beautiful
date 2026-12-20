import { describe, expect, it } from "vitest";
import { HtmlSyntaxError, parseHtmlSource } from "../src/html/parser.js";

describe("parse5 HTML parser & fail-closed guard", () => {
  it("detects fragments accurately even when comments, attributes, or scripts mention <html> or <body>", () => {
    const fragment = '<div title="<html>"><!-- <body> --><script>"<html>"</script>Hello</div>';
    const parsed = parseHtmlSource(fragment);
    expect(parsed.isFullDocument).toBe(false);
    expect(parsed.commentCount).toBe(1);
  });

  it("parses full HTML documents with doctype or top-level <html>/<body>", () => {
    const doc = "<!DOCTYPE html><html><head><title>Test</title></head><body><p>Hi</p></body></html>";
    const parsed = parseHtmlSource(doc);
    expect(parsed.isFullDocument).toBe(true);
  });

  it("allows void elements and SVG self-closing elements without false unclosed errors", () => {
    const html = '<div><br><img src="a.png" alt="x"><svg><path d="M0 0" /></svg></div>';
    const parsed = parseHtmlSource(html);
    expect(parsed.isFullDocument).toBe(false);
  });

  it("accepts HTML5 elements with legally omitted end tags", () => {
    const cases = [
      "<div><p>one<p>two</div>",
      "<ul><li>alpha<li>beta</ul>",
      "<table><tr><td>a<td>b<tr><td>c<td>d</table>",
      "<select><option>1<option>2</select>",
      "<!DOCTYPE html><html><head><title>x</title><body><p>hi"
    ];
    for (const html of cases) {
      expect(() => parseHtmlSource(html)).not.toThrow();
    }
  });

  it("fails closed with HtmlSyntaxError on non-optional unclosed tags, comments, or mismatched elements", () => {
    expect(() => parseHtmlSource("<div unclosed")).toThrow(HtmlSyntaxError);
    expect(() => parseHtmlSource("<!-- unclosed comment")).toThrow(HtmlSyntaxError);
    expect(() => parseHtmlSource("<div><span></div>")).toThrow(HtmlSyntaxError);
    expect(() => parseHtmlSource("<p>hello <b>world</p>")).toThrow(HtmlSyntaxError);

    try {
      parseHtmlSource("<div>\n  <span>\n</div>");
    } catch (err) {
      expect(err).toBeInstanceOf(HtmlSyntaxError);
      const syntaxErr = err as HtmlSyntaxError;
      expect(syntaxErr.line).toBeGreaterThanOrEqual(1);
      expect(syntaxErr.column).toBeGreaterThanOrEqual(1);
    }
  });
});

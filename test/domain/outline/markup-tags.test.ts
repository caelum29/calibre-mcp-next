// visibleText: the text a reader sees in an HTML document, which anchors a spine document in the
// Book text (#105). Linear time is checked in structure/markup-dos.test.ts; this is its behaviour.
import { describe, expect, it } from "vitest";
import { visibleText } from "../../../src/domain/outline/markup-tags.js";

const HIDDEN: ReadonlySet<string> = new Set(["script", "style"]);

describe("visibleText", () => {
  it.each([
    ["tags", "<p>One <b>two</b></p>", "|One |two||"],
    ["a comment, even one holding `>` and tags", "a<!-- x > <p>y</p> -->b", "a|b"],
    ["a comment whose text starts with `>`", "a<!-->b-->c", "a|c"],
    ["a hidden element with its content, for one joiner", "a<script>if (x < y) z = '<p>';</script>b", "a|b"],
    ["a hidden element whatever its case", "a<STYLE type=x>p{}</Style >b", "a|b"],
    ["each of several hidden elements", "<style>s</style>a<script>t</script>b<style>u</style>", "|a|b|"],
  ])("drops %s", (_label, html, text) => {
    expect(visibleText(html, HIDDEN, "|")).toBe(text);
  });

  it.each([
    ["an element not named hidden", "<head>h</head>", "|h|"],
    ["an unclosed comment as text", "a<!-- b", "a<!-- b"],
    ["the content of a hidden element that never closes", "<script>a<p>b", "|a|b"],
    ["an unclosed `<` as text", "a < b", "a < b"],
  ])("keeps %s", (_label, html, text) => {
    expect(visibleText(html, HIDDEN, "|")).toBe(text);
  });

  it("reads on past a stray close tag before a hidden element", () => {
    expect(visibleText("a</script>b<script>c</script>d", HIDDEN, "|")).toBe("a|b|d");
  });

  it("closes a hidden element on its own name only", () => {
    expect(visibleText("<script>a</style>b</script>c", HIDDEN, "|")).toBe("|c");
  });

  it("keeps searching for a hidden element's close after another name never closed", () => {
    expect(visibleText("<style>a<script>b</script>c", HIDDEN, "|")).toBe("|a|c");
  });
});

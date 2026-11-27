// ADR-0017 lets a port change old tests only mechanically; `pnpm port:check` proves no assertion of
// the old tests was changed or dropped, and that formatting and import changes do not count (#101).
import { describe, expect, it } from "vitest";
import { countAssertions, missingAssertions } from "../../scripts/lib/port-check.mjs";

const missing = (old: string, ported: string) =>
  missingAssertions([{ path: "old.test.ts", text: old }], [{ path: "new.test.ts", text: ported }]);

describe("missingAssertions", () => {
  it("reports an expect whose expected value changed, with its old line", () => {
    const old = 'import { f } from "./f.js";\n\nexpect(f(1)).toBe(2);\nexpect(f(2)).toBe(4);\n';
    const ported = 'import { f } from "./f.js";\n\nexpect(f(1)).toBe(3);\nexpect(f(2)).toBe(4);\n';
    expect(missing(old, ported)).toEqual([{ path: "old.test.ts", line: 3, text: "expect(f(1)).toBe(2)" }]);
  });

  it("reports a dropped expect", () => {
    expect(missing("expect(a).toBe(1);\nexpect(b).toBe(2);\n", "expect(a).toBe(1);\n")).toEqual([
      { path: "old.test.ts", line: 2, text: "expect(b).toBe(2)" },
    ]);
  });

  it("reports one of two equal expects when the port keeps only one", () => {
    expect(missing("expect(a).toBe(1);\nexpect(a).toBe(1);\n", "expect(a).toBe(1);\n")).toEqual([
      { path: "old.test.ts", line: 2, text: "expect(a).toBe(1)" },
    ]);
  });

  it("passes a port that only reformatted: line breaks, quotes, trailing commas, arrow parens", () => {
    const old = [
      "expect(parse('a', { strict: true })).toEqual({ kind: 'a', items: [1, 2, 3], });",
      "expect(list.map(x => x.id))",
      "  .toEqual([1, 2]);",
      String.raw`expect(() => run('it\'s')).toThrow(/bad \(input\)/);`,
    ].join("\n");
    const ported = [
      'expect(parse("a", { strict: true })).toEqual({',
      '  kind: "a",',
      "  items: [1, 2, 3],",
      "});",
      "expect(list.map((x) => x.id)).toEqual([1, 2]);",
      String.raw`expect(() => run("it's")).toThrow(/bad \(input\)/);`,
    ].join("\n");
    expect(missing(old, ported)).toEqual([]);
  });

  it("passes a port whose imports, helpers and test names changed", () => {
    const old = [
      'import { chapterNumber } from "../../../src/domain/structure/chapters.js";',
      'it("accepts Chapter 5", () => {',
      '  expect(chapterNumber("Chapter 5")).toBe(5);',
      "});",
    ].join("\n");
    const ported = [
      'import { describe, expect, it } from "vitest";',
      'import { chapterNumber } from "../../../src/domain/outline/structure/chapter-numbers.js";',
      'it("reads an explicit Latin heading", () => {',
      '  expect(chapterNumber("Chapter 5")).toBe(5);',
      "});",
    ].join("\n");
    expect(missing(old, ported)).toEqual([]);
  });

  it("reports a change inside a regex literal, which may hold brackets and quotes", () => {
    expect(missing("expect(s).toMatch(/a)'b/);\n", "expect(s).toMatch(/a)'c/);\n")).toEqual([
      { path: "old.test.ts", line: 1, text: "expect(s).toMatch(/a)'b/)" },
    ]);
  });

  it("ends an assertion at the call that holds it, so a one-line arrow body is compared alone", () => {
    const old = 'it("x", () => expect(a).toBe(1));\nit("y", () => expect(b).toBe(2));\n';
    const ported = 'it("x", () => expect(a).toBe(1));\nit("y", () => expect(b).toBe(3));\n';
    expect(missing(old, ported)).toEqual([{ path: "old.test.ts", line: 2, text: "expect(b).toBe(2)" }]);
  });

  it("ignores assertions inside comments and strings", () => {
    const old = '// expect(a).toBe(1);\nconst note = "expect(b).toBe(2)";\n/* assert(c); */\n';
    expect(missing(old, "")).toEqual([]);
  });

  it("counts expect.soft and node assert calls, but not methods named expect", () => {
    const old = "expect.soft(a).toBe(1);\nassert.equal(b, 2);\nassert(c);\nmatcher.expect(d);\n";
    expect(missing(old, "").map(({ line }) => line)).toEqual([1, 2, 3]);
  });

  it("passes a string the lint rewrote as String.raw, and reports one whose value changed", () => {
    const old = 'expect(clean("\\\\[ 1 \\\\]")).toBe("1");\nexpect(clean("a\\\\b")).toBe("ab");\n';
    const ported = 'expect(clean(String.raw`\\[ 1 \\]`)).toBe("1");\nexpect(clean(String.raw`a\\c`)).toBe("ab");\n';
    expect(missing(old, ported)).toEqual([
      { path: "old.test.ts", line: 2, text: String.raw`expect(clean("a\\b")).toBe("ab")` },
    ]);
  });

  it("drops a trailing comma that follows a String.raw rewrite", () => {
    const old = 'expect(f("a\\\\b", 1)).toBe(1);\n';
    const ported = "expect(f(String.raw`a\\b`, 1,)).toBe(1);\n";
    expect(missing(old, ported)).toEqual([]);
  });

  it("reads a template literal whose ${…} holds braces as one token", () => {
    const old = "expect(msg(`id ${ { a: 1 }.a } done`)).toBe(`x`);\nexpect(b).toBe(1);\n";
    const ported = "expect(msg(`id ${ { a: 1 }.a } done`)).toBe(`y`);\nexpect(b).toBe(1);\n";
    expect(missing(old, ported)).toEqual([
      { path: "old.test.ts", line: 1, text: "expect(msg(`id ${ { a: 1 }.a } done`)).toBe(`x`)" },
    ]);
  });

  it("reads a regex whose character class holds a slash, flags included", () => {
    expect(missing("expect(url).toMatch(/^https:[/][/]x/i);\n", "expect(url).toMatch(/^https:[/][/]x/);\n")).toEqual([
      { path: "old.test.ts", line: 1, text: "expect(url).toMatch(/^https:[/][/]x/i)" },
    ]);
  });

  it("reads a slash after a value as division, not as the start of a regex", () => {
    const old = "expect(a / b).toBe(c / 2);\nexpect(d).toBe(1);\n";
    const ported = "expect(a / b).toBe(c / 2);\nexpect(d).toBe(2);\n";
    expect(missing(old, ported).map(({ line }) => line)).toEqual([2]);
  });

  it("reads a regex after return inside an assertion", () => {
    const old = "expect(() => { return /a;b/.test(s); }).toBe(true);\n";
    expect(missing(old, "expect(() => { return /a;c/.test(s); }).toBe(true);\n").map(({ line }) => line)).toEqual([1]);
  });

  it("ends a statement at a line break when the old file has no semicolons", () => {
    const old = "expect(a).toBe(1)\nexpect(b).toBe(2)\n";
    const ported = "expect(a).toBe(1); /* kept\n as is */\nexpect(b).toBe(3);\n";
    expect(missing(old, ported)).toEqual([{ path: "old.test.ts", line: 2, text: "expect(b).toBe(2)" }]);
  });

  it("passes a last assertion followed by a comment and no line break", () => {
    expect(missing("expect(a).toBe(1) // end", "expect(a).toBe(1);")).toEqual([]);
  });

  it("prints a multi-line old assertion on one line, and passes a longer arrow parameter in parens", () => {
    const old = "expect(items.map(item => item.id))\n  .toEqual([1,   2]);\n";
    expect(missing(old, "expect(items.map((item) => item.id)).toEqual([1, 2]);\n")).toEqual([]);
    expect(missing(old, "")).toEqual([
      { path: "old.test.ts", line: 1, text: "expect(items.map(item => item.id)) .toEqual([1, 2])" },
    ]);
  });

  it("finds an assertion the port moved into another file", () => {
    const old = [{ path: "a.test.ts", text: "expect(a).toBe(1);\nexpect(b).toBe(2);\n" }];
    const ported = [
      { path: "a.test.ts", text: "expect(a).toBe(1);\n" },
      { path: "a-split.test.ts", text: "expect(b).toBe(2);\n" },
    ];
    expect(missingAssertions(old, ported)).toEqual([]);
  });
});

describe("countAssertions", () => {
  it("counts the assertion statements of all files, not the matcher calls inside them", () => {
    const files = [
      { path: "a.test.ts", text: "expect(a).toBe(1);\nexpect(b)\n  .toBe(2);\n" },
      { path: "b.test.ts", text: "assert.equal(c, 3);\n// expect(d).toBe(4);\n" },
    ];
    expect(countAssertions(files)).toBe(3);
  });
});

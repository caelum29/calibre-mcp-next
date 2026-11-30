// The verdict behind the report-language hook (#263): RC sessions reported to Artem in English
// although every brief asked for Ukrainian. Plain words are counted, not letters, so a Ukrainian
// report full of identifiers and acronyms still passes.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { reportLanguage } from "../../scripts/lib/report-language.mjs";

function report(name: string): string {
  return readFileSync(join(import.meta.dirname, "..", "fixtures", "report-language", name), "utf8");
}

// Three Ukrainian and three English plain words: exactly half, the share that still passes.
const HALF = "Перевірив усі тести and fixed them";

describe("reportLanguage", () => {
  it("refuses an English report, with the share of Ukrainian plain words", () => {
    expect(reportLanguage(report("233-english.txt"))).toEqual({ ok: false, share: 0 });
  });

  it.each([
    // 48% of its letters are Cyrillic: a letter count would refuse it
    ["a Ukrainian report full of identifiers, acronyms and an English quote", "round-2-ukrainian.txt"],
    ["a Ukrainian report with #N, code spans and a URL", "247-ukrainian.txt"],
  ])("passes %s", (_label, name) => {
    expect(reportLanguage(report(name))).toEqual({ ok: true });
  });

  it("passes a Ukrainian report with a fenced English log", () => {
    const text = [
      "Тест падав на CI, ось лог:",
      "```",
      "Error: expected the hook to exit with code two but it exited with zero",
      "    at the report language test in the hooks folder of this repository",
      "```",
      "Виправив, тепер зелений.",
    ].join("\n");
    expect(reportLanguage(text)).toEqual({ ok: true });
  });

  it.each([
    ["an empty message", ""],
    ["a short English ack", "Done: PR #259 merged, wt2 free."],
    ["five English plain words", "The branch is pushed now"],
    ["a message of code only", "`pnpm check` `pnpm mutate`\n```\nall tests passed in this run\n```"],
  ])("passes %s", (_label, text) => {
    expect(reportLanguage(text)).toEqual({ ok: true });
  });

  it("refuses six English plain words", () => {
    expect(reportLanguage("The branch is pushed now, sorry")).toEqual({ ok: false, share: 0 });
  });

  it("passes exactly half Ukrainian and refuses one English word more", () => {
    expect(reportLanguage(HALF)).toEqual({ ok: true });
    expect(reportLanguage(`${HALF} quickly`)).toEqual({ ok: false, share: 3 / 7 });
  });

  it.each([
    ["an underscore", "find_books"],
    ["a dot", "search-expression.ts"],
    ["a slash", "origin/main"],
    ["a backslash", String.raw`C:\Users`],
    ["a hash", "#hooks"],
    ["an at sign", "@artem"],
    ["a digit", "wt3"],
    ["camelCase", "expandIsbns"],
    ["two capitals in a row", "ISBN"],
    ["a code span", "`more than four words here`"],
    ["a fenced block", "\n```ts\nconst words = english words here;\n```\n"],
    ["a tilde fence", "\n~~~\nmany English words in here\n~~~\n"],
    ["an indented fence", "\n  ```\n  many English words in here\n  ```\n"],
    ["a fence left open", "\n```\nmany English words to the end"],
  ])("does not count a token with %s", (_label, token) => {
    expect(reportLanguage(`${HALF} ${token}`)).toEqual({ ok: true });
  });

  it.each([
    ["a trailing comma", "quickly,"],
    ["a full stop", "quickly."],
    ["leading punctuation", "(quickly"],
    ["bold markers", "**quickly**"],
    ["one capital", "Quickly"],
    ["an apostrophe", "don't"],
    ["a hyphen", "well-known"],
    ["text after a closed code span", "`x` quickly"],
    ["text after a closed fence", "\n```\nx\n```\nquickly"],
  ])("counts an English word with %s", (_label, token) => {
    expect(reportLanguage(`${HALF} ${token}`)).toEqual({ ok: false, share: 3 / 7 });
  });

  it("splits the words a code span sits between", () => {
    expect(reportLanguage(`${HALF} quickly\`x\`slowly`)).toEqual({ ok: false, share: 3 / 8 });
  });

  it("does not let a stray backtick hide the next paragraph", () => {
    const text = "Перевірив усі тести, `stray\n\nand fixed them quickly ok `x`";
    expect(reportLanguage(text)).toEqual({ ok: false, share: 3 / 9 });
  });

  it("counts a word with a Cyrillic ending as Ukrainian", () => {
    expect(reportLanguage("Тести готові and fixed them all, commit-ив, push-ив")).toEqual({ ok: true });
  });
});

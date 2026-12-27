// What \b, \B, \w and \W of a user's regex mean (#863), at the seam a search uses: compileSafeRegex
// and the real RegexScanner. A word character is a letter, a combining mark or a digit of any
// script, or _; JavaScript's own escapes know only ASCII ones.
import { describe, expect, it } from "vitest";
import { createVmRegexScanner } from "../../../src/adapters/matching/vm-regex-scanner.js";
import { compileSafeRegex } from "../../../src/domain/passages/safe-regex.js";

/** The text of each match of a user's pattern, or the failure. */
function matchesOf(pattern: string, text: string) {
  const regex = compileSafeRegex(pattern);
  if (!regex.ok) return regex.error;
  const scan = createVmRegexScanner().scan(regex.value, text, 1000);
  if (!scan.ok) return scan.error;
  return scan.value.matches.map(({ index, length }) => text.slice(index, index + length));
}

describe("word escapes in a user's regex", () => {
  it.each<[string, [string, string], string[]]>([
    ["Russian", [String.raw`\bтабак\b`, "Табак, табачок и табак."], ["Табак", "табак"]],
    ["Ukrainian", [String.raw`\bїжак\b`, "Їжак, їжаки, їжак"], ["Їжак", "їжак"]],
    ["a one-letter Ukrainian word", [String.raw`\bє\b`, "єнот є, моє"], ["є"]],
    ["Latin with accents", [String.raw`\bcafé\b`, "café, cafés, café"], ["café", "café"]],
  ])("finds the whole word between word boundaries, not a longer one: %s", (_script, [pattern, text], found) => {
    expect(matchesOf(pattern, text)).toEqual(found);
  });

  it.each<[string, [string, string], string[]]>([
    ["Russian", [String.raw`таб\w*`, "табак и табачок"], ["табак", "табачок"]],
    ["Ukrainian", [String.raw`\w+`, "п'ять їжаків і єнот"], ["п", "ять", "їжаків", "і", "єнот"]],
    ["Latin with accents", [String.raw`caf\w*`, "cafés"], ["cafés"]],
    ["a combining mark", [String.raw`caf\w*`, "cafe\u0301s"], ["cafe\u0301s"]],
    ["digits of another script and _", [String.raw`\w+`, "٣٤_x №"], ["٣٤_x"]],
  ])("counts letters, marks and digits as word characters: %s", (_script, [pattern, text], found) => {
    expect(matchesOf(pattern, text)).toEqual(found);
  });

  it("counts none of them as a non-word character", () => {
    expect(matchesOf(String.raw`\W+`, "їжак, і café")).toEqual([", ", " "]);
  });

  it("finds no word boundary inside a Cyrillic word, and one at its edge", () => {
    expect(matchesOf(String.raw`\Bак\B`, "ак так акт знаки")).toEqual(["ак"]);
  });
});

describe("word escapes inside a character class", () => {
  it.each<[string, [string, string], string[]]>([
    ["with a hyphen", [String.raw`[\w-]+`, "пів-на-пів, café-bar"], ["пів-на-пів", "café-bar"]],
    ["before a literal hyphen and a letter", [String.raw`[\w-!]+`, "їжак-! є"], ["їжак-!", "є"]],
    ["negated", [String.raw`[^\w]+`, "їжак, і café"], [", ", " "]],
    ["a non-word character or a letter", [String.raw`[\Wк]+`, "їжак, кіт"], ["к, к"]],
    ["negated non-word, without _", [String.raw`[^\W_]+`, "їжак_є 7"], ["їжак", "є", "7"]],
  ])("follow the same definition: %s", (_form, [pattern, text], found) => {
    expect(matchesOf(pattern, text)).toEqual(found);
  });
});

// Adlam, the script of Fula, and the emoji are both two UTF-16 code units a character.
const ADLAM = "\u{1e92b}\u{1e935}";

describe("word escapes on characters of two code units", () => {
  it.each<[string, [string, string], string[]]>([
    ["alone", [String.raw`\w+`, `${ADLAM} 😀 x`], [ADLAM, "x"]],
    ["between word boundaries", [String.raw`\b${ADLAM}\b`, `x${ADLAM} ${ADLAM}`], [ADLAM]],
    ["beside non-word characters", [String.raw`\W+`, `${ADLAM} 😀`], [" 😀"]],
    ["in a class", [String.raw`[\w-]+`, `${ADLAM}-${ADLAM} 😀`], [`${ADLAM}-${ADLAM}`]],
    ["with the u flag", [String.raw`(?u)\w+`, `${ADLAM} 😀 їжак`], [ADLAM, "їжак"]],
  ])("treat a letter as one character: %s", (_role, [pattern, text], found) => {
    expect(matchesOf(pattern, text)).toEqual(found);
  });
});

// 𝐱 and 𝟎 are letters or digits, 𝛁 is a sign, and all three start with the same code unit.
describe("word escapes on mathematical letters and signs", () => {
  it.each<[string, [string, string], string[]]>([
    ["alone", [String.raw`\w+`, "𝐱𝛁𝟎"], ["𝐱", "𝟎"]],
    ["beside other scripts of two code units", [String.raw`\w+`, `𝐱𝛁 ${ADLAM} 𐐨`], ["𝐱", ADLAM, "𐐨"]],
  ])("tell them apart: %s", (_where, [pattern, text], found) => {
    expect(matchesOf(pattern, text)).toEqual(found);
  });
});

// The word characters sit on both sides of the units an emoji is made of, U+D800 to U+DFFF.
describe("word escapes on an emoji between word characters of the text", () => {
  it.each<[string, [string, string], string[]]>([
    ["word", [String.raw`\w+`, "я ﬁ 😀"], ["я", "ﬁ"]],
    ["non-word", [String.raw`\W+`, "漢Ａ😀"], ["😀"]],
  ])("count it as no word character: %s", (_escape, [pattern, text], found) => {
    expect(matchesOf(pattern, text)).toEqual(found);
  });
});

describe("what the word escapes leave as it was", () => {
  // Except in the last row, each expected value is what JavaScript's own regex finds.
  it.each<[string, [string, string], string[]]>([
    ["ASCII words", [String.raw`\b\w+\b`, "the store_2, it's"], ["the", "store_2", "it", "s"]],
    ["ASCII non-words", [String.raw`\W+`, "a, b-c"], [", ", "-"]],
    ["an escaped hyphen, refused under the u flag", [String.raw`\w\-\w`, "a-b"], ["a-b"]],
    ["a lone brace, refused under the u flag", [String.raw`\w{`, "a{ b"], ["a{"]],
    ["a hyphen after an escape in a class", [String.raw`[\w-.]+`, "a-b.c d"], ["a-b.c", "d"]],
    ["a backspace in a class", [String.raw`\w[\b]`, "a\bb"], ["a\b"]],
    ["an escaped backslash before w", [String.raw`\\w\b`, String.raw`\w w`], [String.raw`\w`]],
    ["both escapes in one class", [String.raw`^[\w\W]+$`, "a, b"], ["a, b"]],
    ["a class without a word escape beside one", [String.raw`[ab]\w`, "a1 -b c2"], ["a1"]],
    ["another escape beside a non-word one in a class", [String.raw`[\W\d]+`, "ab, 12 d"], [", 12 "]],
    ["a hyphen after a non-word escape between letters", [String.raw`[a\W-z]+`, "ab-z"], ["a", "-z"]],
    ["non-word characters between digits and letters", [String.raw`\w+`, "1:a@B[c"], ["1", "a", "B", "c"]],
    ["both escapes in one negated class", [String.raw`a[^\w\W]`, "a, ab"], []],
    ["an inline flag", [String.raw`(?s)\w.\w`, "a\nb"], ["a\nb"]],
    ["a circled letter, a symbol with a case pair", [String.raw`[\w]+`, "яⓐѐ"], ["я", "ѐ"]],
  ])("matches as before: %s", (_form, [pattern, text], found) => {
    expect(matchesOf(pattern, text)).toEqual(found);
  });

  it("finds no word character in a text that has none", () => {
    expect(matchesOf(String.raw`\w`, "… — !")).toEqual([]);
  });

  it("judges the pattern as written: 100 escapes are 200 characters, and pass", () => {
    expect(matchesOf(String.raw`\w`.repeat(100), "ї".repeat(100))).toEqual(["ї".repeat(100)]);
  });
});

describe("the time a word escape takes", () => {
  // The scanner's own limit of one second applies: a slower scan gives pattern_timeout.
  it.each([
    ["a word boundary", String.raw`\bкит\b`],
    ["a repeated class", String.raw`[\w-]+!`],
  ])("stays within the time limit on 700,000 Cyrillic characters: %s", (_form, pattern) => {
    const text = "Он достал из кармана табак, а табачок лежал рядом; їжак і єнот. ".repeat(11_000);
    expect(matchesOf(pattern, text.slice(0, 700_000))).toEqual([]);
  });

  it("does not backtrack exponentially on a repeated class", () => {
    expect(matchesOf(String.raw`[\w-]+x!`, "a".repeat(2000))).toEqual([]);
  });

  it("compiles a long pattern on a text of every script at once", () => {
    let text = "";
    for (let point = 0x21; point < 0x2_00_00; point += 3) {
      if (point < 0xd8_00 || point > 0xdf_ff) text += `${String.fromCodePoint(point)} `;
    }
    expect(matchesOf(String.raw`\w`.repeat(100), text)).toEqual([]);
  });
});

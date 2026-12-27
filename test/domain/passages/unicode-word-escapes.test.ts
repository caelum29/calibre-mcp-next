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

// The volume, book and part numbers a title names ("Vol. II", "Book Two", "Том 2"), wherever it names
// them: they tell the volumes of one work apart (#862, GLOSSARY: Duplicate). Pure.
import { romanToInt } from "../kernel/roman-numeral.js";

const NUMBER_WORDS = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];

/** The words of each kind; a number of one kind says nothing about a number of another. */
const KINDS = ["volume|vol|том", "book|книга", "part|часть|частина"];

// Roman numerals include the Cyrillic і and х, which a Ukrainian keyboard gives for I and X. Letters
// need a separator after the word and digits do not: "vol2", but "booki" is no Book I.
const KIND_PATTERNS = KINDS.map(
  (words) =>
    new RegExp(
      String.raw`(?<![\p{L}\p{N}])(?:${words})(?:[\s.-]*(\d+)|[\s.-]+([ivxlcdmіх]+|${NUMBER_WORDS.join("|")}))(?![\p{L}\p{N}])`,
      "gu",
    ),
);

/** The numbers a title names of each kind, in the order of the title; an empty list for a kind it does not name. */
export type VolumeNumbers = readonly (readonly number[])[];

/** The number `letters` write as an English word or a Roman numeral; undefined for neither ("Book mix"). */
function numberOf(letters: string): number | undefined {
  const word = NUMBER_WORDS.indexOf(letters);
  if (word !== -1) return word + 1;
  return romanToInt(letters.replaceAll("і", "i").replaceAll("х", "x")) ?? undefined;
}

/** The volume numbers of a whole title, lowercased and accent-folded, asides and edition phrase included. */
export function volumeNumbers(title: string): VolumeNumbers {
  return KIND_PATTERNS.map((pattern) =>
    [...title.matchAll(pattern)].flatMap(([, digits, letters = ""]) =>
      digits === undefined ? (numberOf(letters) ?? []) : Number(digits),
    ),
  );
}

/**
 * True when both titles name a number of one kind and the numbers differ. The first is compared with the
 * first and so on, so "Volume 1 (Complete Works, Volume 5)" is still a copy of "Volume 1".
 */
export function volumeNumbersConflict(a: VolumeNumbers, b: VolumeNumbers): boolean {
  return a.some((numbers, kind) =>
    numbers.some((number, at) => {
      const other = b[kind]?.[at];
      return other !== undefined && other !== number;
    }),
  );
}

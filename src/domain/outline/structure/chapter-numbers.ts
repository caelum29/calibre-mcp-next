// Chapter-number parsing for heading lines: explicit "Chapter N" words (Latin + Cyrillic),
// Roman-numeral headings and CJK numerals. Split out of chapters.ts; pure, no I/O.

// Explicit chapter heading: "Chapter 5", "Capítulo 5: ...", "Глава 5.", "Розділ 3".
// Latin chapter words (en/fr/de/es/pt/it/nl) + Cyrillic (ru/uk) + "ch."; "ch.?" stays
// last so the longer words win. Captures the number (1..99 — drops years like "2025.")
// and the line remainder so we can reject prose cross-references.
export const EXPLICIT_CHAPTER =
  /^\s*(?:chapter|chapitre|kapitel|cap[ií]tulo|capitolo|hoofdstuk|глава|глави|розділ|розд[іi]л|часть|частина|раздел|ch\.?)\s*(\d{1,2})\b(.*)$/i;

// A heading's number is followed by end-of-line, punctuation, or a Capitalized title
// word. A lowercase continuation ("Chapter 6 explores…", "Глава 5 рассматривает…") is
// prose, not a heading. Uppercase class covers Latin-1 (À-Þ) and Cyrillic (RU + UK
// І/Ї/Є/Ґ), so "Überblick" and "Программное" both qualify.
const HEADING_TAIL = /^\s*$|^\s*[.:\-—–]|^\s+[A-ZÀ-Þ0-9А-ЯЁІЇЄҐ"“(]/u;

// Roman-numeral chapter heading: "I: Loomings", "II. The Carpet-Bag". Requires a
// separator and a Capitalized title, so a bare "I" (page divider) is not a chapter.
const ROMAN_HEAD = /^\s*([IVXLCDM]+)\s*[:.]\s+[A-ZÀ-Þ"“(]/;
const ROMAN_VALUES = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 } as const satisfies Record<string, number>;

// CJK chapter headings: explicit "第N章" and Markdown "## 一 · …" / "## 第一讲".
const CN_NUM_VALUES = {
  〇: 0,
  零: 0,
  一: 1,
  二: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
} as const satisfies Record<string, number>;
const CN_NUM_UNITS = { 十: 10, 百: 100, 千: 1000 } as const satisfies Record<string, number>;
const CN_NUM_CLASS = "〇零一二两三四五六七八九十百千";
const FW_DIGITS = "０-９"; // full-width Arabic digits (Japanese typesetting: "第１章")
const CN_CHAPTER = new RegExp(`^\\s*第\\s*([0-9${FW_DIGITS}${CN_NUM_CLASS}]+)\\s*[章回卷节篇讲]`);
const MD_CN_HEADING = new RegExp(`^#{1,6}\\s+第?\\s*([${FW_DIGITS}${CN_NUM_CLASS}]+)\\s*[·、.:：章回卷节篇讲]`);

/** Own-key lookup in a numeral table; undefined for characters outside it. */
function lookup(table: Readonly<Record<string, number>>, key: string): number | undefined {
  return Object.hasOwn(table, key) ? table[key] : undefined;
}

function intToRoman(n: number): string {
  const table: [number, string][] = [
    [1000, "M"],
    [900, "CM"],
    [500, "D"],
    [400, "CD"],
    [100, "C"],
    [90, "XC"],
    [50, "L"],
    [40, "XL"],
    [10, "X"],
    [9, "IX"],
    [5, "V"],
    [4, "IV"],
    [1, "I"],
  ];
  let out = "";
  for (const [val, sym] of table) {
    while (n >= val) {
      out += sym;
      n -= val;
    }
  }
  return out;
}

/** Convert a Roman numeral to int, rejecting non-canonical forms ("IIII", "VV") and >200. */
function romanToInt(raw: string): number | null {
  const s = raw.toUpperCase();
  let total = 0;
  let prev = 0;
  for (let i = s.length - 1; i >= 0; i--) {
    const v = lookup(ROMAN_VALUES, s.charAt(i));
    if (v === undefined) return null;
    total += v < prev ? -v : v;
    prev = Math.max(prev, v);
  }
  if (total === 0 || total > 200) return null;
  return intToRoman(total) === s ? total : null;
}

/** Parse a Chinese (or ASCII-digit) chapter numeral into an int (1..999). */
function cnNumeralToInt(s: string): number | null {
  if (/^[0-9０-９]+$/.test(s)) {
    const n = Number(s.replaceAll(/[０-９]/g, (d) => String(d.charCodeAt(0) - 0xff_10)));
    return n >= 1 && n <= 999 ? n : null;
  }
  let section = 0;
  let current = 0;
  for (const ch of s) {
    const digit = lookup(CN_NUM_VALUES, ch);
    if (digit !== undefined) {
      current = digit;
      continue;
    }
    const unit = lookup(CN_NUM_UNITS, ch);
    if (unit === undefined) return null;
    section += (current || 1) * unit;
    current = 0;
  }
  const total = section + current;
  return total >= 1 && total <= 999 ? total : null;
}

/** Return the chapter number if `line` is a genuine chapter heading, else null. */
export function chapterNumber(line: string): number | null {
  const s = line.trim();
  if (s.length > 80) return null; // headings are short; long lines are prose
  const m = EXPLICIT_CHAPTER.exec(s);
  if (m) {
    const [, num = "", tail = ""] = m;
    if (HEADING_TAIL.test(tail)) return Number(num);
  }
  const rm = ROMAN_HEAD.exec(s);
  if (rm) return romanToInt(rm[1] ?? "");
  const cm = CN_CHAPTER.exec(s) ?? MD_CN_HEADING.exec(s);
  if (cm) return cnNumeralToInt(cm[1] ?? "");
  return null;
}

// Roman numerals as chapter headings (outline) and the volume numbers of titles (the Duplicate rule)
// write them. Pure.

const ROMAN_VALUES: ReadonlyMap<string, number> = new Map([
  ["I", 1],
  ["V", 5],
  ["X", 10],
  ["L", 50],
  ["C", 100],
  ["D", 500],
  ["M", 1000],
]);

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
export function romanToInt(raw: string): number | null {
  const s = raw.toUpperCase();
  let total = 0;
  let prev = 0;
  for (let i = s.length - 1; i >= 0; i--) {
    const v = ROMAN_VALUES.get(s.charAt(i));
    if (v === undefined) return null;
    total += v < prev ? -v : v;
    prev = Math.max(prev, v);
  }
  if (total === 0 || total > 200) return null;
  return intToRoman(total) === s ? total : null;
}

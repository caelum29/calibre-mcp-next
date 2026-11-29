// A partial publication date pinned to its first day (#423, #495), ported from the pubdate branch
// of the Old server's formatFieldValue in src/calibre/metadata-fields.ts (ADR-0017). Pure.

/**
 * Calibre fills the missing parts of a partial date from today (2020 → 2020-<this month>-15),
 * so the stored date would depend on when the write ran (#423): pin them to the first day.
 * Calibre then stores the 1st as the 2nd, which keeps the month right in every timezone (#495).
 * Any other value passes through as typed.
 */
export function normalisePubdate(value: string): string {
  const v = value.trim();
  if (/^\d{4}$/.test(v)) return `${v}-01-01`;
  const ym = /^(\d{4})-(\d{1,2})$/.exec(v);
  // only real months; "2020-13" stays as typed and is Calibre's call
  if (ym?.[1] !== undefined && ym[2] !== undefined && Number(ym[2]) >= 1 && Number(ym[2]) <= 12) {
    return `${ym[1]}-${ym[2].padStart(2, "0")}-01`;
  }
  return value;
}

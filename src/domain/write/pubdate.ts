// The pubdate forms a Write call may give (#278) and a partial date pinned to its first day (#423,
// #495), ported from the pubdate branch of the Old server's formatFieldValue in
// src/calibre/metadata-fields.ts (ADR-0017). Pure.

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

/** A day, then an optional ISO 8601 time of day and offset. */
const DATE_TIME =
  /^(\d{4})-(\d{2})-(\d{2})(?:T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{3})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)?)?$/;

/** Whether the date exists in the calendar: no 29 February 2021, no 31 April. */
function isRealDay(year: number, month: number, day: number): boolean {
  const date = new Date(0);
  // setUTCFullYear, not Date.UTC, which reads years 0 to 99 as 1900 to 1999
  date.setUTCFullYear(year, month - 1, day);
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

/** Whether a trimmed value is a full date or date-time this tool takes. */
function isFullDate(value: string): boolean {
  const parts = DATE_TIME.exec(value);
  return parts !== null && isRealDay(Number(parts[1]), Number(parts[2]), Number(parts[3]));
}

/**
 * The pubdate to write for a call's value, or undefined when it is none of the forms taken: "" (clears),
 * a year, a year-month, a real day or an ISO date-time on one. Calibre reads any other string by a
 * locale's rule (05/06/2020 is May or June) or fills it from today ("May 2020" is the 15th) (#278).
 */
export function pubdateToWrite(value: string): string | undefined {
  const v = value.trim();
  if (v === "" || isFullDate(v)) return v;
  const pinned = normalisePubdate(v);
  // a year or a real year-month is pinned; anything else comes back as typed
  return pinned === v ? undefined : pinned;
}

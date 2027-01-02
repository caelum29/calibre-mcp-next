// The day rule (#393): Calibre stores a date the human set as local midnight converted to UTC, so the
// calendar day they meant is the UTC date of that instant plus 12 hours. #391 reuses it for custom dates.

/** Half a day: local midnight anywhere from UTC−11 to UTC+12 lands inside the same UTC day. */
const HALF_DAY_MS = 12 * 60 * 60 * 1000;

/**
 * The calendar day (`YYYY-MM-DD`) a human set in Calibre, from the UTC instant Calibre stores for it.
 * A value that is no instant comes back as it came, so a hand-mangled date still shows.
 */
export function calendarDay(instant: string): string {
  const ms = Date.parse(instant);
  if (Number.isNaN(ms)) return instant;
  return new Date(ms + HALF_DAY_MS).toISOString().slice(0, 10);
}

/** The year of the day {@link calendarDay} gives, which is the one calibre_get_book shows; undefined without one. */
export function publicationYear(published: string | undefined): number | undefined {
  const year = published === undefined ? null : /^(\d{4})-/.exec(calendarDay(published));
  return year === null ? undefined : Number(year[1]);
}

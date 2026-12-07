// The day rule (#393): Calibre stores a date the human set as local midnight converted to UTC, so the
// calendar day they meant is the UTC date of that instant plus 12 hours. #391 reuses it for custom dates.

/** The calendar day (`YYYY-MM-DD`) a human set in Calibre, from the UTC instant Calibre stores for it. */
export function calendarDay(instant: string): string {
  throw new Error(`calendarDay not implemented: ${instant}`);
}

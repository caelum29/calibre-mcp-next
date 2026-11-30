// Types for report-language.mjs, so the TypeScript tests can import it without allowJs.

/** A report passes, or is refused with the share of its plain words that are Ukrainian (0 to 1). */
export type ReportVerdict = { ok: true } | { ok: false; share: number };

/** The share of plain words with a Cyrillic letter a report needs. */
export const MIN_UKRAINIAN_SHARE: 0.5;

/** Whether a report to Artem is written in Ukrainian, judged by its plain words outside code. */
export function reportLanguage(text: string): ReportVerdict;

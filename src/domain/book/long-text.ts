// The display rule for Calibre's long text (#472): a Book's Comments and a custom column of
// datatype comments. Pure.

/** How Calibre interprets a long-text column (`display.interpret_as`); Comments are always HTML. */
export const LONG_TEXT_FORMS = ["html", "markdown", "long-text", "short-text"] as const;
export type LongTextForm = (typeof LONG_TEXT_FORMS)[number];

/** `value` as the model reads it; null when it has nothing to show. */
export function shownLongText(_value: string, _form: LongTextForm, _link: string): string | null {
  throw new Error("not implemented");
}

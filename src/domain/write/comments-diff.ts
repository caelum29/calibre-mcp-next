// How a write of long text shows its diff (ADR-0049, #672, #517): a Book's Comments or a custom column
// of datatype comments. The old value as stored, cut and for the Untrusted fence only, and the new one
// as its length and start, since the caller wrote it. Pure.
import { charCount, replacedLongText } from "../book/long-text.js";
import { UNTRUSTED_FENCE_LEGEND, type UntrustedFence } from "../book-text/untrusted-fence.js";
import type { JsonValue } from "../kernel/json.js";
import type { BookUpdate, FieldDiff } from "./book-update.js";

/** How much of the new value a diff shows. */
const AFTER_CHARS = 120;

/** Whether a changed Field of `update` is long text: the Comments, or a comments column it set. */
export const isLongTextDiff = (update: BookUpdate, { field }: FieldDiff): boolean =>
  field === "comments" || (update.commentsColumns ?? []).some((column) => column.field === field);

/** A new long text as the diff shows it, `310 chars ("<p>A short intro…")`; null when the write cleared it. */
function shownNewText(value: JsonValue): string | null {
  if (typeof value !== "string") return null;
  const all = Array.from(value);
  const start = all.length > AFTER_CHARS ? `${all.slice(0, AFTER_CHARS).join("")}…` : value;
  return `${charCount(value)} (${JSON.stringify(start)})`;
}

/** The text line of a changed long text: the old length, then the new length and start. */
export function longTextDiffLine({ field, before, after }: FieldDiff): string {
  const was = typeof before === "string" ? charCount(before) : "none";
  return `- ${field}: ${was} → ${shownNewText(after) ?? "none"}`;
}

/** A diff entry as structuredContent carries it: only long text changes shape, `before` through `wrap`. */
export function longTextDiffShown(update: BookUpdate, diff: FieldDiff, wrap: (text: string) => string): FieldDiff {
  if (!isLongTextDiff(update, diff)) return diff;
  const { before, after } = diff;
  return {
    field: diff.field,
    before: typeof before === "string" ? wrap(replacedLongText(before)) : before,
    after: shownNewText(after),
  };
}

/** What a result says about the markup and attributes a long-text write dropped, before the old values. */
export function droppedMarkupLines(update: BookUpdate): string[] {
  const columns = update.commentsColumns ?? [];
  return [
    ...(update.commentsRemoved ? [`The sanitiser removed from comments: ${update.commentsRemoved.join(", ")}.`] : []),
    ...(update.lostMarkup ? [`The new Comments lack markup the old ones held: ${update.lostMarkup.join(", ")}.`] : []),
    ...columns.flatMap(({ field, removed, lostMarkup }) => [
      ...(removed ? [`The sanitiser removed from ${field}: ${removed.join(", ")}.`] : []),
      ...(lostMarkup ? [`The new ${field} lacks markup the old value held: ${lostMarkup.join(", ")}.`] : []),
    ]),
  ];
}

/** The old values of the changed long texts, last in the text, inside `fence`; nothing without one, so they are never bare. */
export function replacedLongTextLines(update: BookUpdate, fence: UntrustedFence | null): string[] {
  if (fence === null) return [];
  const replaced = update.changed.flatMap((diff) => {
    const { field, before } = diff;
    if (!isLongTextDiff(update, diff) || typeof before !== "string") return [];
    const label = field === "comments" ? "Comments" : field;
    return [`${label} before this write:`, fence.wrap(replacedLongText(before))];
  });
  return replaced.length > 0 ? [UNTRUSTED_FENCE_LEGEND, ...replaced] : [];
}

// How a Comments write shows its diff (ADR-0049, #672): the old Comments as stored HTML, cut and for
// the Untrusted fence only, and the new ones as their length and start, since the caller wrote them. Pure.
import { replacedLongText } from "../book/long-text.js";
import { UNTRUSTED_FENCE_LEGEND, type UntrustedFence } from "../book-text/untrusted-fence.js";
import type { JsonValue } from "../kernel/json.js";
import type { FieldDiff } from "./book-update.js";

/** How much of the new Comments a diff shows. */
const AFTER_CHARS = 120;

// Code points, as the cut of a long text counts them.
const chars = (value: string): string => `${Array.from(value).length.toLocaleString("en-US")} chars`;

/** The new Comments as the diff shows them, `310 chars ("<p>A short intro…")`; null when the write cleared them. */
function shownNewComments(value: JsonValue): string | null {
  if (typeof value !== "string") return null;
  const all = Array.from(value);
  const start = all.length > AFTER_CHARS ? `${all.slice(0, AFTER_CHARS).join("")}…` : value;
  return `${chars(value)} (${JSON.stringify(start)})`;
}

/** The text line of a changed Comments: the old length, then the new length and start. */
export function commentsDiffLine({ before, after }: FieldDiff): string {
  const was = typeof before === "string" ? chars(before) : "none";
  return `- comments: ${was} → ${shownNewComments(after) ?? "none"}`;
}

/** A diff entry as structuredContent carries it: only the Comments change shape, `before` through `wrap`. */
export function commentsDiffShown(diff: FieldDiff, wrap: (text: string) => string): FieldDiff {
  if (diff.field !== "comments") return diff;
  const { before, after } = diff;
  return {
    field: diff.field,
    before: typeof before === "string" ? wrap(replacedLongText(before)) : before,
    after: shownNewComments(after),
  };
}

/** The old Comments of a diff, last in the text, inside `fence`; nothing without one, so they are never bare. */
export function replacedCommentsLines(changed: readonly FieldDiff[], fence: UntrustedFence | null): string[] {
  const before = changed.find((diff) => diff.field === "comments")?.before;
  if (fence === null || typeof before !== "string") return [];
  return [UNTRUSTED_FENCE_LEGEND, "Comments before this write:", fence.wrap(replacedLongText(before))];
}

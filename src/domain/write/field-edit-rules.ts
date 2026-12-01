// Field edit rules (#278, decided on #286): one pure step from a Write call's Field edits to the
// values Calibre stores, or one refusal, run before anything is read, so a Preview shows and a
// Confirmation signs what will be written. Built-in Fields only: custom columns need the Library.
import { err, ok, type Result } from "../kernel/result.js";
import type { FieldEdits } from "./book-update.js";
import { sameItemName } from "./field-values.js";
import { pubdateToWrite } from "./pubdate.js";

/** Why a call's Field edits cannot be written as given: the same refusal in both update tools. */
export type FieldRefusal =
  | { code: "invalid_input"; reason: "comma_in_tag"; tags: string[] }
  | { code: "invalid_input"; reason: "ampersand_in_author"; authors: string[] }
  | { code: "invalid_input"; reason: "malformed_pubdate"; value: string }
  | { code: "invalid_input"; reason: "rating_off_half_step"; value: number };

const FIELD_REFUSAL_REASONS: readonly string[] = [
  "comma_in_tag",
  "ampersand_in_author",
  "malformed_pubdate",
  "rating_off_half_step",
] satisfies FieldRefusal["reason"][];

/** Whether an invalid_input is a Field refusal, which {@link describeFieldRefusal} words. */
export const isFieldRefusal = (error: { reason: string }): error is FieldRefusal =>
  FIELD_REFUSAL_REASONS.includes(error.reason);

/** Tags as Calibre stores them: trimmed, empty ones dropped, one per name in the spelling first given. */
export function tidyTags(tags: readonly string[] | undefined): string[] {
  const out: string[] = [];
  for (const raw of tags ?? []) {
    const tag = raw.trim();
    if (tag !== "" && !out.some((seen) => sameItemName(seen, tag))) out.push(tag);
  }
  return out;
}

/** The refusal for the tags that hold a comma, or undefined when none does. */
export function commaInTags(tags: readonly string[]): FieldRefusal | undefined {
  // set-fields stores "a,b" as one tag "a;b" (Calibre's multiple_text), never as two tags.
  const commas = tags.filter((tag) => tag.includes(","));
  return commas.length > 0 ? { code: "invalid_input", reason: "comma_in_tag", tags: commas } : undefined;
}

// Calibre stores a rating as int(stars * 2), so 3.3 would land as 3 stars unasked.
const onHalfStep = (stars: number): boolean => stars >= 0 && stars <= 5 && Number.isInteger(stars * 2);

/** The Field edits in the form Calibre stores them, or why the call is refused, Fields in Calibre's order. */
export function normaliseFieldEdits(edits: FieldEdits): Result<FieldEdits, FieldRefusal> {
  // set-fields stores "Smith & Jones" as one author "Smith ; Jones", never as two authors.
  const ampersands = (edits.authors ?? []).filter((author) => author.includes("&"));
  if (ampersands.length > 0) return err({ code: "invalid_input", reason: "ampersand_in_author", authors: ampersands });
  const tags = edits.tags === undefined ? undefined : tidyTags(edits.tags);
  const commas = commaInTags(tags ?? []);
  if (commas) return err(commas);
  const { rating, pubdate } = edits;
  if (rating !== undefined && !onHalfStep(rating)) {
    return err({ code: "invalid_input", reason: "rating_off_half_step", value: rating });
  }
  const written = pubdate === undefined ? undefined : pubdateToWrite(pubdate);
  if (pubdate !== undefined && written === undefined) {
    return err({ code: "invalid_input", reason: "malformed_pubdate", value: pubdate });
  }
  return ok({ ...edits, ...(tags && { tags }), ...(written !== undefined && { pubdate: written }) });
}

const quoted = (values: readonly string[]): string => values.map((value) => `"${value}"`).join(", ");

/** An author entry split on its ampersands, as the entries to pass instead. */
const splitAuthor = (author: string): string[] =>
  author
    .split("&")
    .map((name) => name.trim())
    .filter(Boolean);

/** What the model reads for a refused Field edit, and what to pass instead. */
export function describeFieldRefusal(refusal: FieldRefusal): string {
  switch (refusal.reason) {
    case "comma_in_tag": {
      const stored = refusal.tags.map((tag) => `"${tag}" as "${tag.replaceAll(",", ";")}"`).join(", ");
      return `Calibre would store each of these tags as one tag with ";" for its comma: ${stored}. Pass each tag as its own entry.`;
    }
    case "ampersand_in_author": {
      const example = `[${quoted(splitAuthor(refusal.authors[0] ?? ""))}]`;
      return `These authors entries hold "&", which Calibre would not store as written: ${quoted(refusal.authors)}. Pass each author as its own entry (${example}).`;
    }
    case "malformed_pubdate":
      return `pubdate "${refusal.value}" is not a date this tool takes. Pass a year (2020), a year-month (2020-05), a day (2020-05-17), an ISO date-time (2020-05-17T10:00:00Z), or "" to clear it.`;
    case "rating_off_half_step":
      return `rating ${refusal.value} is not a rating Calibre stores. Pass 0 to 5 in half steps (3.5); 0 clears it.`;
  }
}

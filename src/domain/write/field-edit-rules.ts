// Field edit rules (#278, decided on #286): one pure step from a Write call's Field edits to the
// values Calibre stores, or one refusal, run before anything is read, so a Preview shows and a
// Confirmation signs what will be written. Built-in Fields, and the custom column rules that need
// only a value once the Book's columns are read: a custom rating's half step (#398), a custom date's day (#431).
// Comments go through the sanitiser here, and a comments column's value through the same rule (ADR-0049).
import { CUT_MARK_EXAMPLE, holdsCutMark } from "../book/long-text.js";
import { err, ok, type Result } from "../kernel/result.js";
import type { CustomValue, FieldEdits } from "./book-update.js";
import { holdsText, sanitiseCommentsHtml } from "./comments-html.js";
import { sameItemName } from "./field-values.js";
import { languageCode, type UnreadLanguage } from "./language-codes.js";
import { isFullDate, normalisePubdate } from "./pubdate.js";

/** A rating Calibre would not store as asked; `field` names a custom rating column (#398), absent for `rating`. */
export interface RatingOffHalfStep {
  code: "invalid_input";
  reason: "rating_off_half_step";
  value: CustomValue;
  field?: string;
}

/** A custom date column value that is not a day, a year or a year-month, nor a clear (#431). */
export interface MalformedCustomDate {
  code: "invalid_input";
  reason: "malformed_custom_date";
  field: string;
  value: CustomValue;
}

/** Why a call's Field edits cannot be written as given: the same refusal in both update tools. */
export type FieldRefusal =
  | { code: "invalid_input"; reason: "comma_in_tag"; tags: string[] }
  | { code: "invalid_input"; reason: "empty_tags" }
  | { code: "invalid_input"; reason: "ampersand_in_author"; authors: string[] }
  | { code: "invalid_input"; reason: "malformed_pubdate"; value: string }
  | MalformedCustomDate
  | RatingOffHalfStep
  | { code: "invalid_input"; reason: "unknown_language"; languages: UnreadLanguage[] }
  /** The value holds calibre_get_book's cut mark: written back, it would drop the rest (ADR-0049). `field` names a comments column, absent for the Comments. */
  | { code: "invalid_input"; reason: "cut_comments"; field?: string }
  /** The value has no text once sanitised: refused, so a mangled value never wipes the old one (#515). */
  | { code: "invalid_input"; reason: "empty_comments"; removed: string[]; field?: string }
  /** A comments column Calibre interprets as Markdown (#517). */
  | { code: "invalid_input"; reason: "markdown_column"; field: string }
  /** A number, a boolean or a list for a comments column, which holds text. */
  | { code: "invalid_input"; reason: "column_not_text"; field: string; value: CustomValue };

/** The Field edits as Calibre will store them, with what the sanitiser removed from the Comments. */
export interface NormalisedFieldEdits extends FieldEdits {
  /** Set when the call sets Comments; empty when the sanitiser removed nothing. */
  commentsRemoved?: string[] | undefined;
}

const FIELD_REFUSAL_REASONS: readonly string[] = [
  "comma_in_tag",
  "empty_tags",
  "ampersand_in_author",
  "malformed_pubdate",
  "malformed_custom_date",
  "rating_off_half_step",
  "unknown_language",
  "cut_comments",
  "empty_comments",
  "markdown_column",
  "column_not_text",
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

/**
 * A number, or a numeric string as its number (`"4.5"`), as the Book's own rating parameter takes
 * one. The domain may not import zod: keep in step with `fromNumericString` in src/tools/kit/coerce.ts.
 */
function numericStars(value: CustomValue): number | undefined {
  if (typeof value === "number") return value;
  if (typeof value !== "string" || value.trim() === "") return undefined;
  const stars = Number(value);
  return Number.isFinite(stars) ? stars : undefined;
}

/**
 * The stars to write in a custom rating column; refuses stars off a half step, as the Book's own
 * rating does (#398). 0 or null clears it: Calibre stores 0 as none, which reads back as null, so 0
 * is written as null for a re-read to match (ADR-0027).
 */
export function customRatingToWrite(field: string, value: CustomValue): Result<number | null, RatingOffHalfStep> {
  if (value === null) return ok(null);
  const stars = numericStars(value);
  if (stars !== undefined && onHalfStep(stars)) return ok(stars === 0 ? null : stars);
  return err({ code: "invalid_input", reason: "rating_off_half_step", value, field });
}

/** A trimmed custom date as the day to write: null clears it; undefined when it is none of the forms taken. */
function customDayOf(value: string): string | null | undefined {
  if (value === "") return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return isFullDate(value) ? value : undefined;
  // a year or a real year-month is pinned to its first day; anything else comes back as typed
  const pinned = normalisePubdate(value);
  return pinned === value ? undefined : pinned;
}

/**
 * The day to write in a custom date column (#431), or the refusal: a real day as it is, a year or a
 * year-month pinned to its first day, "" or null to clear it. Calibre reads a custom date as a local
 * time, so a time of day would land on whatever day it falls in there; a partial date it fills from
 * today, and any other string it reads by a locale's rule. Unlike pubdate, it does not move the 1st.
 */
export function customDateToWrite(field: string, value: CustomValue): Result<string | null, MalformedCustomDate> {
  const day = value === null ? null : typeof value === "string" ? customDayOf(value.trim()) : undefined;
  return day === undefined ? err({ code: "invalid_input", reason: "malformed_custom_date", field, value }) : ok(day);
}

/** A whole tag list to write, tidied, or why it is refused. */
function tagsToWrite(given: readonly string[]): Result<string[], FieldRefusal> {
  const tags = tidyTags(given);
  // Only empty entries is more likely a slip than a wish to clear every tag: [] says that (Artem, #316).
  if (given.length > 0 && tags.length === 0) return err({ code: "invalid_input", reason: "empty_tags" });
  const commas = commaInTags(tags);
  return commas ? err(commas) : ok(tags);
}

/** Languages as the codes Calibre stores, one each in the order first given, or every entry it would drop. */
function languagesToWrite(given: readonly string[]): Result<string[], FieldRefusal> {
  const codes: string[] = [];
  const unread: UnreadLanguage[] = [];
  for (const entry of given) {
    const code = languageCode(entry);
    if (!code.ok) unread.push(code.error);
    else if (!codes.includes(code.value)) codes.push(code.value);
  }
  // Calibre drops an entry it cannot read, so a typo would shorten the list with no error (#283).
  return unread.length > 0 ? err({ code: "invalid_input", reason: "unknown_language", languages: unread }) : ok(codes);
}

/**
 * The pubdate to write for a call's value, or undefined when it is none of the forms taken: "" (clears),
 * a year, a year-month, a real day or an ISO date-time on one. Calibre reads any other string by a
 * locale's rule (05/06/2020 is May or June) or fills it from today ("May 2020" is the 15th).
 */
function pubdateToWrite(value: string): string | undefined {
  const v = value.trim();
  if (v === "" || isFullDate(v)) return v;
  const pinned = normalisePubdate(v);
  // a year or a real year-month is pinned; anything else comes back as typed
  return pinned === v ? undefined : pinned;
}

/**
 * An author sort as Calibre stores it: a run of whitespace is one space and the ends are trimmed
 * (#634 probe), so nothing but spaces clears it.
 */
const authorSortToWrite = (value: string): string => value.replaceAll(/\s+/g, " ").trim();

/** The pubdate to write once the rating and the pubdate pass, or the refusal of the first Calibre would not store as asked. */
function checkedRatingAndPubdate({ rating, pubdate }: FieldEdits): Result<string | undefined, FieldRefusal> {
  if (rating !== undefined && !onHalfStep(rating)) {
    return err({ code: "invalid_input", reason: "rating_off_half_step", value: rating });
  }
  const written = pubdate === undefined ? undefined : pubdateToWrite(pubdate);
  if (pubdate !== undefined && written === undefined) {
    return err({ code: "invalid_input", reason: "malformed_pubdate", value: pubdate });
  }
  return ok(written);
}

/**
 * The long text to write for a call's value, or why not: "" or whitespace clears it and a value with
 * the cut mark is refused. With `html` it is sanitised, and refused when no text is left; without, it
 * is written as given (ADR-0049). `field` names a comments column in a refusal, absent for the Comments.
 */
export function longTextToWrite(
  given: string,
  { field, html }: { field?: string; html: boolean },
): Result<{ value: string; removed: string[] }, FieldRefusal> {
  if (given.trim() === "") return ok({ value: "", removed: [] });
  const named = field === undefined ? {} : { field };
  // Text calibre_get_book showed cut is not the whole text: written back, it would drop the rest.
  if (holdsCutMark(given)) return err({ code: "invalid_input", reason: "cut_comments", ...named });
  if (!html) return ok({ value: given, removed: [] });
  const sanitised = sanitiseCommentsHtml(given);
  // Only "" or whitespace clears: a hostile or mangled value must not wipe the old text (#515).
  return holdsText(sanitised.html)
    ? ok({ value: sanitised.html, removed: sanitised.removed })
    : err({ code: "invalid_input", reason: "empty_comments", removed: sanitised.removed, ...named });
}

/**
 * The Field edits in the form Calibre stores them, or why the call is refused: languages first, then
 * the other Fields in Calibre's order.
 */
export function normaliseFieldEdits(edits: FieldEdits): Result<NormalisedFieldEdits, FieldRefusal> {
  // languages are checked first: Artem's decision on #321 (Deviation 5 b)
  const languages = edits.languages === undefined ? ok(undefined) : languagesToWrite(edits.languages);
  if (!languages.ok) return languages;
  // set-fields stores "Smith & Jones" as one author "Smith ; Jones", never as two authors.
  const ampersands = (edits.authors ?? []).filter((author) => author.includes("&"));
  if (ampersands.length > 0) return err({ code: "invalid_input", reason: "ampersand_in_author", authors: ampersands });
  const tags = edits.tags === undefined ? ok(undefined) : tagsToWrite(edits.tags);
  if (!tags.ok) return tags;
  const written = checkedRatingAndPubdate(edits);
  if (!written.ok) return written;
  const comments = edits.comments === undefined ? ok(undefined) : longTextToWrite(edits.comments, { html: true });
  if (!comments.ok) return comments;
  return ok({
    ...edits,
    ...(edits.authorSort !== undefined && { authorSort: authorSortToWrite(edits.authorSort) }),
    ...(tags.value && { tags: tags.value }),
    ...(written.value !== undefined && { pubdate: written.value }),
    ...(languages.value && { languages: languages.value }),
    ...(comments.value && { comments: comments.value.value, commentsRemoved: comments.value.removed }),
  });
}

/** Values in double quotes, comma-separated, as the refusal texts name them. */
export const quoted = (values: readonly string[]): string => values.map((value) => `"${value}"`).join(", ");

/** An author entry split on its ampersands, as the entries to pass instead. */
const splitAuthor = (author: string): string[] =>
  author
    .split("&")
    .map((name) => name.trim())
    .filter(Boolean);

/** One languages entry Calibre would drop, quoted, with why. */
function unreadText(unread: UnreadLanguage): string {
  switch (unread.why) {
    case "no_code":
      return `"${unread.entry}" (no language by that English name or ISO 639 code)`;
    case "bibliographic_code":
      return `"${unread.entry}" (a 639-2/B code Calibre does not read: use "${unread.use}")`;
    case "placeholder":
      return `"${unread.entry}" (the code ${unread.code}, which names no language)`;
  }
}

type LongTextRefusal = Extract<
  FieldRefusal,
  { reason: "cut_comments" | "empty_comments" | "markdown_column" | "column_not_text" }
>;

/** What the model reads for HTML the sanitiser left no text of, in the Comments or in a column. */
function describeEmptyLongText({ field, removed }: { field?: string; removed: readonly string[] }): string {
  const what = removed.length > 0 ? `: it removed ${removed.join(", ")}` : "";
  const [name, stays, them] =
    field === undefined
      ? ["comments", "the Comments stay as they were", "them"]
      : [field, `${field} stays as it was`, "it"];
  return `${name} has no text once sanitised${what}. Nothing was written, and ${stays}. Pass the text to keep, or "" to clear ${them}.`;
}

/** What the model reads for a refused long text: the Comments, or a comments column by name. */
function describeLongTextRefusal(refusal: LongTextRefusal): string {
  switch (refusal.reason) {
    case "cut_comments": {
      const [whole, it] = refusal.field === undefined ? ["Comments", "them"] : ["value", "it"];
      return `${refusal.field ?? "comments"} holds the mark calibre_get_book puts where it cut a long text ("${CUT_MARK_EXAMPLE}"): the text was shown cut, and writing it back would drop the rest. Read the whole ${whole} with calibre_get_book full_comments=true, then write ${it} without the mark.`;
    }
    case "empty_comments":
      return describeEmptyLongText(refusal);
    case "markdown_column":
      return `${refusal.field} is a Markdown column, which this tool does not write: Calibre answers a write to it with rendered HTML, so the write cannot be verified. Nothing was written. Edit it in Calibre.`;
    case "column_not_text":
      return `${refusal.field} is a long-text column and takes text, not ${JSON.stringify(refusal.value)}. Pass the text, or "" or null to clear it.`;
  }
}

/** What the model reads for a refused Field edit, and what to pass instead. */
export function describeFieldRefusal(refusal: FieldRefusal): string {
  switch (refusal.reason) {
    case "comma_in_tag": {
      const stored = refusal.tags.map((tag) => `"${tag}" as "${tag.replaceAll(",", ";")}"`).join(", ");
      return `Calibre would store each of these tags as one tag with ";" for its comma: ${stored}. Pass each tag as its own entry.`;
    }
    case "empty_tags":
      return "tags holds only empty entries, which would clear every tag. Pass [] to clear the tags, or the tags to keep.";
    case "ampersand_in_author": {
      const example = `[${quoted(splitAuthor(refusal.authors[0] ?? ""))}]`;
      return `These authors entries hold "&", which Calibre would not store as written: ${quoted(refusal.authors)}. Pass each author as its own entry (${example}).`;
    }
    case "malformed_pubdate":
      return `pubdate "${refusal.value}" is not a date this tool takes. Pass a year (2020), a year-month (2020-05), a day (2020-05-17), an ISO date-time (2020-05-17T10:00:00Z), or "" to clear it.`;
    case "malformed_custom_date":
      return `${refusal.field} ${JSON.stringify(refusal.value)} is not a date a custom date column takes. Pass a day (2026-03-01), a year (2026) or a year-month (2026-03), with no time of day, or "" or null to clear it.`;
    case "rating_off_half_step":
      return `${refusal.field ?? "rating"} ${JSON.stringify(refusal.value)} is not a rating Calibre stores. Pass 0 to 5 in half steps (3.5); 0 clears it.`;
    case "unknown_language":
      return `These languages entries are not languages Calibre stores, and it would drop them: ${refusal.languages.map(unreadText).join(", ")}. Pass each language as its English name (Ukrainian) or ISO 639 code (uk, ukr); [] clears them.`;
    case "cut_comments":
    case "empty_comments":
    case "markdown_column":
    case "column_not_text":
      return describeLongTextRefusal(refusal);
  }
}

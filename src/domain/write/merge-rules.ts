// What a Book merge moves (GLOSSARY: Book merge), ported from the Old server's src/domain/merge.ts
// (ADR-0017): where each Format goes and which Fields change. An independent reimplementation of
// what Calibre's own merge is seen to do, never a translation of its GPL code (ADR-0043). Pure.
import type { BookSummaryRecord, CustomField, FieldValue } from "../book/book.js";
import { calendarDay } from "../book/calendar-day.js";
import { sameFieldValue, type ChangeValue, type FieldChanges } from "./field-values.js";
import { mergeIdentifierChanges } from "./merge-identifiers.js";
import { mergeTags } from "./tag-ops.js";

/** A Book as the merge rules read it. */
export type MergeInputBook = Pick<
  BookSummaryRecord,
  | "id"
  | "title"
  | "authors"
  | "formats"
  | "formatSizes"
  | "tags"
  | "identifiers"
  | "publisher"
  | "rating"
  | "published"
  | "series"
  | "comments"
  | "customFields"
>;

/** Where one Format of a Source Book goes: to the Target Book, or dropped with its Source Book. */
export interface FormatMove {
  format: string;
  sourceId: number;
  action: "moves" | "dropped";
  /** The file's size in bytes; absent when Calibre gives none. */
  size?: number;
}

/**
 * Where each Format of the Source Books goes: the Target Book's copy of a Format always wins, and among
 * Source Books the first one's.
 */
export function planFormatMoves(target: MergeInputBook, sources: readonly MergeInputBook[]): FormatMove[] {
  const claimed = new Set(target.formats);
  const moves: FormatMove[] = [];
  for (const { id: sourceId, formats = [], formatSizes = [] } of sources) {
    for (const format of formats) {
      const size = formatSizes.find((file) => file.format === format)?.size;
      const action = claimed.has(format) ? "dropped" : "moves";
      moves.push({ format, sourceId, action, ...(size !== undefined && { size }) });
      claimed.add(format);
    }
  }
  return moves;
}

/** Calibre's title and author for a Book without one, which its own merge fills. */
const isUnknown = (value: string): boolean => ["", "unknown"].includes(value.trim().toLowerCase());

/** The Fields filled when the Target Book's is empty, by Calibre's names; each gives undefined for an empty value. */
const FILLED: Record<string, (book: MergeInputBook) => ChangeValue | undefined> = {
  title: ({ title }) => (isUnknown(title) ? undefined : title),
  authors: ({ authors }) => (authors.every(isUnknown) ? undefined : authors),
  publisher: ({ publisher }) => publisher || undefined,
  // 0 is unrated
  rating: ({ rating }) => rating || undefined,
  // The day, not the stored instant: set-fields moves a UTC date on a 1st or a month's last day by one, so the
  // midnight stored for 1 June, 31 May in UTC, would come back as 30 May
  pubdate: ({ published }) => published && calendarDay(published),
};

/** Each empty Field of the Target Book, from the first Source Book that has one. */
function filledFields(target: MergeInputBook, sources: readonly MergeInputBook[]): FieldChanges {
  const changes: FieldChanges = {};
  for (const [field, valueOf] of Object.entries(FILLED)) {
    if (valueOf(target) !== undefined) continue;
    const value = sources.map(valueOf).find((v) => v !== undefined);
    if (value !== undefined) changes[field] = value;
  }
  return changes;
}

/** The series of the first Source Book that has one, with its index, for a Target Book in no series. */
function filledSeries(target: MergeInputBook, sources: readonly MergeInputBook[]): FieldChanges {
  const series = target.series ? undefined : sources.find((source) => source.series)?.series;
  return series ? { series: series.name, series_index: series.index } : {};
}

/** The Target Book's tags in their order, then what the Source Books add. */
function mergedTags(target: MergeInputBook, sources: readonly MergeInputBook[]): FieldChanges {
  const merged = mergeTags(
    target.tags,
    sources.flatMap((source) => source.tags),
    [],
  );
  return merged.added.length === 0 ? {} : { tags: merged.tags };
}

/** Whether `text` is one of the blank-line-parted texts of `joined`, their ends aside: Calibre strips those of a long text it stores. */
const holdsText = (joined: string, text: string): boolean =>
  `\n\n${joined.trim()}\n\n`.includes(`\n\n${text.trim()}\n\n`);

/** Long texts joined with a blank line, the Target Book's `own` first; a text it already holds is not added again. */
const joinedTexts = (own: string, given: readonly string[]): string =>
  given.reduce((joined, text) => {
    if (text.trim() === "" || holdsText(joined, text)) return joined;
    return joined === "" ? text : `${joined}\n\n${text}`;
  }, own);

/** The Comments joined, when a Source Book adds to them. */
function mergedComments(target: MergeInputBook, sources: readonly MergeInputBook[]): FieldChanges {
  const own = target.comments ?? "";
  const comments = joinedTexts(
    own,
    sources.map((source) => source.comments ?? ""),
  );
  return comments === own ? {} : { comments };
}

/** The Target Book's identifiers, and each type it lacks from the first Source Book that has it. */
function mergedIdentifiers(target: MergeInputBook, sources: readonly MergeInputBook[]): FieldChanges {
  const added = new Map<string, string>();
  for (const [type, value] of sources.flatMap((source) => Object.entries(source.identifiers))) {
    if (!Object.hasOwn(target.identifiers, type) && !added.has(type)) added.set(type, value);
  }
  return added.size === 0 ? {} : mergeIdentifierChanges(target, { identifiers: Object.fromEntries(added) });
}

/**
 * The built-in Fields the Source Books change on the Target Book, whole new values under Calibre's names:
 * an empty one filled, tags and identifiers added to, Comments joined. Only the Fields that change.
 */
export function mergeBuiltinMetadata(target: MergeInputBook, sources: readonly MergeInputBook[]): FieldChanges {
  return {
    ...filledFields(target, sources),
    ...filledSeries(target, sources),
    ...mergedTags(target, sources),
    ...mergedComments(target, sources),
    ...mergedIdentifiers(target, sources),
  };
}

/** Whether a column holds no value: a rating of 0 stars is unrated, while a number 0 and a no are values (#429). */
function isUnset({ datatype, value }: CustomField): boolean {
  if (value === null || (datatype === "rating" && value === 0)) return true;
  return typeof value === "string" && value.trim() === "";
}

/** A column's value as set-fields takes it and stores it unchanged: a series-like one with its number in brackets. */
export const columnValue = ({ datatype, value, index }: CustomField): FieldValue =>
  datatype === "series" && value !== null && index !== undefined ? `${String(value)} [${index}]` : value;

const textOf = ({ value }: CustomField): string => (typeof value === "string" ? value : "");
const listOf = ({ value }: CustomField): string[] => (Array.isArray(value) ? value : []);

/** Whether a merge adds to the column's value, instead of only filling an empty one: several values, or a long text. */
export const isAddedTo = ({ datatype, separator }: CustomField): boolean =>
  datatype === "comments" || separator !== undefined;

/** The Target Book's `own` column with what the same column of each Source Book adds to it. */
function mergedColumn(own: CustomField, given: readonly CustomField[]): FieldValue {
  if (own.datatype === "comments") return joinedTexts(textOf(own), given.map(textOf)) || null;
  if (own.separator !== undefined) return mergeTags(listOf(own), given.flatMap(listOf), []).tags;
  const filler = isUnset(own) ? given.find((column) => !isUnset(column)) : undefined;
  return columnValue(filler ?? own);
}

/**
 * The custom columns the Source Books change on the Target Book, whole new values by key: one of several values and
 * a long text added to, any other filled when empty. Calibre's own merge leaves them behind (ADR-0043). `sources` is
 * each Source Book's columns.
 */
export function mergeCustomMetadata(
  targetFields: readonly CustomField[],
  sources: readonly (readonly CustomField[])[],
): FieldChanges {
  const changes: FieldChanges = {};
  for (const own of targetFields) {
    // Calibre builds its value from other columns
    if (own.datatype === "composite") continue;
    const merged = mergedColumn(
      own,
      sources.flatMap((columns) => columns.filter(({ key }) => key === own.key)),
    );
    if (!sameFieldValue(merged, columnValue(own))) changes[own.key] = merged;
  }
  return changes;
}

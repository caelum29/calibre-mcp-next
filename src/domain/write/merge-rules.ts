// What a Book merge moves (GLOSSARY: Book merge), ported from the Old server's src/domain/merge.ts
// (ADR-0017): where each Format goes and which Fields change. An independent reimplementation of
// what Calibre's own merge is seen to do, never a translation of its GPL code (ADR-0043). Pure.
import type { BookSummaryRecord } from "../book/book.js";
import { calendarDay } from "../book/calendar-day.js";
import type { ChangeValue, FieldChanges } from "./field-values.js";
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

/** Whether `text` is one of the blank-line-parted texts of `joined`, their ends aside: Calibre strips those of what it stores. */
const holdsComments = (joined: string, text: string): boolean =>
  `\n\n${joined.trim()}\n\n`.includes(`\n\n${text.trim()}\n\n`);

/** The Comments joined with a blank line, the Target Book's first; a text they already hold is not added again. */
function mergedComments(target: MergeInputBook, sources: readonly MergeInputBook[]): FieldChanges {
  const own = target.comments ?? "";
  const comments = sources.reduce((joined, { comments: text = "" }) => {
    if (text.trim() === "" || holdsComments(joined, text)) return joined;
    return joined === "" ? text : `${joined}\n\n${text}`;
  }, own);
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

/** A custom column's value on one Book. */
export interface CustomFieldValue {
  label: string;
  datatype: string;
  isMultiple: boolean;
  value: unknown;
  /** Series index of a series-like column. */
  extra?: number;
}

/** Whether a column holds no value; numbers and booleans, false among them, are values. */
function customEmpty({ datatype, value }: CustomFieldValue): boolean {
  if (value === null || value === undefined) return true;
  if (typeof value === "string") {
    return value.trim() === "" || (datatype === "datetime" && value.startsWith("0101-01-01"));
  }
  return Array.isArray(value) && value.length === 0;
}

/** One value as `calibredb set_metadata --field` takes it. */
function encodeCustom(datatype: string, { value, extra }: CustomFieldValue): ChangeValue {
  if (datatype === "bool") return value ? "true" : "false";
  if (datatype === "series") return extra === undefined ? String(value) : `${String(value)} [${extra}]`;
  if (Array.isArray(value)) return value.map(String);
  return typeof value === "number" ? value : String(value);
}

const textOf = ({ value }: CustomFieldValue): string => (typeof value === "string" ? value : "");
const listOf = ({ value }: CustomFieldValue): string[] => (Array.isArray(value) ? value.map(String) : []);

/** The new value of one column of the Target Book; undefined when it does not change. */
function mergedColumn(own: CustomFieldValue, given: readonly CustomFieldValue[]): ChangeValue | undefined {
  if (own.datatype === "composite") return undefined;
  if (own.datatype === "comments") {
    const merged = [...new Set([textOf(own), ...given.map(textOf)])].filter(Boolean).join("\n\n");
    return merged === textOf(own) ? undefined : merged;
  }
  if (own.isMultiple) {
    const { tags, added } = mergeTags(listOf(own), given.flatMap(listOf), []);
    return added.length === 0 ? undefined : tags;
  }
  const filler = customEmpty(own) ? given.find((field) => !customEmpty(field)) : undefined;
  return filler && encodeCustom(own.datatype, filler);
}

/** The custom columns the Source Books change on the Target Book; `sources` is each Source Book's columns. */
export function mergeCustomMetadata(
  targetFields: readonly CustomFieldValue[],
  sources: readonly (readonly CustomFieldValue[])[],
): FieldChanges {
  const changes: FieldChanges = {};
  for (const own of targetFields) {
    const given = sources.flatMap((fields) => fields.filter(({ label }) => label === own.label));
    const merged = mergedColumn(own, given);
    if (merged !== undefined) changes[own.label] = merged;
  }
  return changes;
}

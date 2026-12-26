// What a Book merge moves (GLOSSARY: Book merge), ported from the Old server's src/domain/merge.ts
// (ADR-0017): where each Format goes and which built-in Fields change. An independent reimplementation of
// what Calibre's own merge is seen to do, never a translation of its GPL code (ADR-0043). Pure.
import { sameFieldValue, type ChangeValue } from "./field-values.js";

/** A Book as the merge rules read it. */
export interface MergedBook {
  id: number;
  title: string;
  authors: string[];
  /** Lowercase formats (e.g. "epub"). */
  formats: string[];
  tags: string[];
  identifiers: Record<string, string | undefined>;
  publisher?: string | undefined;
  rating?: number | undefined;
  pubdate?: string | undefined;
  series?: string | undefined;
  seriesIndex?: number | undefined;
  comments?: string | undefined;
}

/** Disposition of one source format: moved to the target, or dropped (target's copy wins). */
export interface FormatMove {
  /** Lowercase format (e.g. "epub"). */
  format: string;
  sourceId: number;
  action: "moves" | "dropped";
}

/**
 * Plan per-source format dispositions. The target's copy of a format always wins; among
 * sources, first-come wins (matches processing order — later duplicates are dropped).
 */
export function planFormatMoves(target: MergedBook, sources: MergedBook[]): FormatMove[] {
  const claimed = new Set(target.formats.map((f) => f.toLowerCase()));
  const moves: FormatMove[] = [];
  for (const src of sources) {
    for (const fmt of src.formats.map((f) => f.toLowerCase())) {
      if (claimed.has(fmt)) {
        moves.push({ format: fmt, sourceId: src.id, action: "dropped" });
      } else {
        claimed.add(fmt);
        moves.push({ format: fmt, sourceId: src.id, action: "moves" });
      }
    }
  }
  return moves;
}

/** Calibre's undefined-date sentinel (0101-01-01…) counts as "no pubdate". */
const isEmptyDate = (d?: string): boolean => !d || d.startsWith("0101-01-01");

/** "Unknown" is Calibre's placeholder author — counts as empty for fill-if-empty. */
const authorsEmpty = (authors: string[]): boolean =>
  authors.length === 0 || (authors.length === 1 && authors[0]?.trim().toLowerCase() === "unknown");

/** First source (in order) whose field passes `has`; undefined when none does. */
function firstSource<T>(sources: MergedBook[], pick: (b: MergedBook) => T | undefined): T | undefined {
  for (const s of sources) {
    const v = pick(s);
    if (v !== undefined) return v;
  }
  return undefined;
}

/** The fields filled from the first source that has one, only when the target's is empty. */
const FILLED: Record<string, (b: MergedBook) => ChangeValue | undefined> = {
  title: (b) => (b.title.trim() === "" ? undefined : b.title),
  authors: (b) => (authorsEmpty(b.authors) ? undefined : b.authors),
  publisher: (b) => b.publisher || undefined,
  rating: (b) => b.rating || undefined,
  pubdate: (b) => (isEmptyDate(b.pubdate) ? undefined : b.pubdate),
};

function filledFields(target: MergedBook, sources: MergedBook[]): Record<string, ChangeValue> {
  const changes: Record<string, ChangeValue> = {};
  for (const [field, valueOf] of Object.entries(FILLED)) {
    if (valueOf(target) !== undefined) continue;
    const value = firstSource(sources, valueOf);
    if (value !== undefined) changes[field] = value;
  }
  return changes;
}

function filledSeries(target: MergedBook, sources: MergedBook[]): Record<string, ChangeValue> {
  if (target.series) return {};
  const src = sources.find((s) => s.series);
  if (!src?.series) return {};
  return { series: src.series, ...(src.seriesIndex !== undefined && { series_index: src.seriesIndex }) };
}

/** tags: union, target's order first, then new tags in source order */
function mergedTags(target: MergedBook, sources: MergedBook[]): Record<string, ChangeValue> {
  const seen = new Set(target.tags.map((t) => t.toLowerCase()));
  const tags = [...target.tags];
  for (const tag of sources.flatMap((src) => src.tags)) {
    if (seen.has(tag.toLowerCase())) continue;
    seen.add(tag.toLowerCase());
    tags.push(tag);
  }
  return tags.length === target.tags.length ? {} : { tags };
}

/** comments: concat with \n\n, skipping empties and ones identical to the target's original */
function mergedComments(target: MergedBook, sources: MergedBook[]): Record<string, ChangeValue> {
  const parts = target.comments ? [target.comments] : [];
  for (const { comments } of sources) if (comments && !parts.includes(comments)) parts.push(comments);
  const comments = parts.join("\n\n");
  return comments === (target.comments ?? "") ? {} : { comments };
}

/** identifiers: union; later sources overwrite earlier, the target overlays last (precedence) */
function mergedIdentifiers(target: MergedBook, sources: MergedBook[]): Record<string, ChangeValue> {
  const identifiers: Record<string, string> = {};
  for (const { identifiers: held } of [...sources, target]) {
    for (const [scheme, v] of Object.entries(held)) if (v !== undefined) identifiers[scheme] = v;
  }
  return sameFieldValue(identifiers, target.identifiers) ? {} : { identifiers };
}

/**
 * Merge built-in metadata from `sources` into `target` per Calibre's rules:
 * fill-if-empty (title, authors, publisher, rating, series+index, pubdate), union (tags),
 * `\n\n`-concat (comments, skipping ones identical to the target's original), identifiers
 * union with target-precedence. Returns ONLY the fields whose value actually changes.
 */
export function mergeBuiltinMetadata(target: MergedBook, sources: MergedBook[]): Record<string, ChangeValue> {
  return {
    ...filledFields(target, sources),
    ...filledSeries(target, sources),
    ...mergedTags(target, sources),
    ...mergedComments(target, sources),
    ...mergedIdentifiers(target, sources),
  };
}

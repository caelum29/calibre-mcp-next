// Section spans of a book's extracted text (#695): level, title, parent and range per span, from
// one Outline source placed once (#127). Precedence: PDF outline, else EPUB TOC, else the chapter
// detectors. The index adds a matter kind per span on top (never embedded, #620). Pure and SDK-free.

import { scanPageStarts } from "../../book-text/page-offsets.js";
import { detectChapters, type DetectOptions } from "../chapters.js";
import type { EpubToc } from "../epub-toc.js";
import { BODY_KIND, MATTER_KINDS, type MatterKind } from "./matter-kind.js";
import { findTitleLine, type OutlineEntry, type TitleLines } from "../pdf-outline.js";
import { MAX_SECTION_LEVEL } from "../section-depth.js";

/** Where a book's spans came from, by precedence. */
export type SectionSource = "pdf-outline" | "epub-toc" | "chapters";

/** One section of the book text, in the Book text's character coordinates. */
export interface SectionRange {
  /** Title, whitespace collapsed, at most MAX_SECTION_TITLE chars. */
  title: string;
  /** Nesting depth, 1 = top level (parts are a level of their own). */
  level: number;
  /**
   * Offset of the section start: its heading's first line when found, else its page / spine-doc
   * start, or the start of a split heading before it on that page or doc.
   */
  charStart: number;
  /** Start of the next section at the same or a higher level (text end for the last). */
  charEnd: number;
  /** Index of the parent span in the same array; null at top level. */
  parent: number | null;
}

/** A section as the index stores it: its range and the matter kind of the chunks it covers. */
export interface SectionSpan extends SectionRange {
  /** The kind of the chunks covering most of the span (one classifier, #605). */
  matterKind: MatterKind;
}

/** The spans one Outline source placed, in document order. */
export interface PlacedSections {
  source: SectionSource;
  sections: readonly SectionRange[];
}

/** All spans of one book in document order; `source` is null when no structure was found. */
export interface BookSections<S extends SectionRange = SectionRange> {
  source: SectionSource | null;
  sections: S[];
}

/** Longest stored title: a run-away outline entry must not bloat every row. */
export const MAX_SECTION_TITLE = 200;
// An outline or TOC needs at least this many placed entries to beat the text detectors.
const MIN_ENTRIES = 2;

interface Placed {
  title: string;
  level: number;
  start: number;
  /** Offset of the heading's last line: `start` unless the heading is split. */
  last: number;
}

interface ChunkRange {
  charStart: number;
  charEnd: number;
}

/** The book's chunk spans and the matter kind of each (parallel arrays). */
export interface ChunkMatter {
  chunks: readonly ChunkRange[];
  kinds: readonly MatterKind[];
}

/**
 * The section spans of `text`: from its PDF outline, else its EPUB TOC, else the chapter
 * detectors (level 1 only). One placement pass: whatever else the Outline says (its Front
 * matter end) is derived from this result, never from a second pass (#127).
 */
export function bookSections(text: string, structure: DetectOptions): BookSections {
  const pick = (): { source: SectionSource; placed: Placed[] } | null => {
    const outline = structure.outline ? placeOutline(text, structure.outline) : [];
    if (outline.length >= MIN_ENTRIES) return { source: "pdf-outline", placed: outline };
    const toc = structure.epubToc ? placeToc(text, structure.epubToc) : [];
    if (toc.length >= MIN_ENTRIES) return { source: "epub-toc", placed: toc };
    // The text detectors alone: an outline or TOC that did not place is no better here.
    const chapters = detectChapters(text).chapters.map((c) => ({
      title: c.heading,
      level: 1,
      start: c.startChar,
      last: c.startChar,
    }));
    return chapters.length > 0 ? { source: "chapters", placed: chapters } : null;
  };
  const picked = pick();
  if (!picked) return { source: null, sections: [] };
  return { source: picked.source, sections: nest(text.length, inOrder(picked.placed)) };
}

/**
 * The spans with the matter kind of each: `matter` holds the book's chunk spans and their kinds
 * from `matterKinds`, so a span's kind always agrees with the chunks it covers.
 */
export function withMatterKinds(placed: BookSections, matter: ChunkMatter): BookSections<SectionSpan> {
  return { ...placed, sections: placed.sections.map((s) => ({ ...s, matterKind: majorityKind(s, matter) })) };
}

/** Outline entries → offsets: the entry's page start, snapped to its title line on that page. */
function placeOutline(text: string, entries: readonly OutlineEntry[]): Placed[] {
  const pages = scanPageStarts(text);
  if (pages.length < 2) return []; // no page breaks to map onto
  const out: Placed[] = [];
  for (const e of entries) {
    if (e.page === null || e.page < 1 || e.page > pages.length || e.level > MAX_SECTION_LEVEL) continue;
    const pageStart = pages[e.page - 1];
    if (pageStart === undefined) continue; // unreachable: 1 <= page <= pages.length
    const pageEnd = pages[e.page] ?? text.length;
    out.push({ title: e.title, level: e.level, ...snap(text, out, { from: pageStart, end: pageEnd, title: e.title }) });
  }
  return out;
}

/** TOC entries → offsets: the spine-doc anchor; a #fragment entry snaps to its title line in that doc. */
function placeToc(text: string, toc: EpubToc): Placed[] {
  const docIndex = new Map(toc.anchors.map((a, i) => [a.href, i]));
  const out: Placed[] = [];
  for (const e of toc.entries) {
    const di = docIndex.get(e.href);
    if (di === undefined || e.level > MAX_SECTION_LEVEL) continue; // doc not anchored in the text
    const anchor = toc.anchors[di];
    if (anchor === undefined) continue; // unreachable: di indexes toc.anchors
    const docStart = anchor.start;
    const docEnd = toc.anchors[di + 1]?.start ?? text.length;
    const lines = e.fragment
      ? snap(text, out, { from: docStart, end: docEnd, title: e.title })
      : { start: docStart, last: docStart };
    out.push({ title: e.title, level: e.level, ...lines });
  }
  return out;
}

/** The title lines in [from, end), searched past the previous entry's so two can't share one. */
function snap(text: string, prev: readonly Placed[], target: { from: number; end: number; title: string }): TitleLines {
  const { from, end, title } = target;
  const before = prev.at(-1);
  const after = before && before.start >= from && before.start < end ? before.last + 1 : from;
  const found = after < end ? findTitleLine(text, { start: after, end }, title) : null;
  if (found) return found;
  // behind a split heading the page start is earlier than it: inOrder would drop the entry
  if (before && after > from && before.last > before.start) return { start: before.start, last: before.last };
  return { start: from, last: from };
}

/**
 * Entries in document order with clean titles: an entry that starts before the previous one is
 * dropped, and so is one at the same offset unless it is deeper (a part and its first chapter
 * on one page). Untitled entries are dropped.
 */
function inOrder(placed: readonly Placed[]): Placed[] {
  const kept: Placed[] = [];
  for (const p of placed) {
    const title = cleanTitle(p.title);
    const prev = kept.at(-1);
    if (!title || (prev && (p.start < prev.start || (p.start === prev.start && p.level <= prev.level)))) continue;
    kept.push({ ...p, title });
  }
  return kept;
}

function cleanTitle(raw: string): string {
  const t = raw
    .replace(/^#+\s*/, "")
    .replaceAll(/\s+/g, " ")
    .trim();
  return t.length > MAX_SECTION_TITLE ? t.slice(0, MAX_SECTION_TITLE).trimEnd() : t;
}

/** Flat leveled starts → nested spans; a span ends where the next one at its level or above starts. */
function nest(textLength: number, items: readonly Placed[]): SectionRange[] {
  const out: SectionRange[] = [];
  const open: number[] = [];
  for (const it of items) {
    for (;;) {
      const top = open.at(-1);
      const topSpan = top === undefined ? undefined : out[top];
      if (!topSpan || topSpan.level < it.level) break;
      topSpan.charEnd = it.start;
      open.pop();
    }
    out.push({
      title: it.title,
      level: it.level,
      charStart: it.start,
      charEnd: textLength,
      parent: open.at(-1) ?? null,
    });
    open.push(out.length - 1);
  }
  return out;
}

/** Chunks are sorted by start: index of the first one that ends past `offset` (binary search). */
function firstChunkEndingAfter(chunks: readonly ChunkRange[], offset: number): number {
  let lo = 0;
  let hi = chunks.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    const c = chunks[mid];
    if (c && c.charEnd <= offset) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * The matter kind covering most of the span's characters, from the chunks' kinds. Classifying a
 * whole section with `classifyChunk` would misfire: its prose guard and legal-wording test are
 * tuned for chunk-sized text. Ties go to the earlier kind in MATTER_KINDS (body first).
 */
function majorityKind(span: ChunkRange, matter: ChunkMatter): MatterKind {
  const { chunks, kinds } = matter;
  const chars = new Map<MatterKind, number>();
  for (let i = firstChunkEndingAfter(chunks, span.charStart); i < chunks.length; i++) {
    const c = chunks[i];
    if (c === undefined || c.charStart >= span.charEnd) break;
    const overlap = Math.min(c.charEnd, span.charEnd) - Math.max(c.charStart, span.charStart);
    const kind = kinds[i] ?? BODY_KIND;
    if (overlap > 0) chars.set(kind, (chars.get(kind) ?? 0) + overlap);
  }
  // No overlapping chunk (a span past a truncated or unchunked tail) means no evidence; body is
  // the classifier's own default, so such a span is labelled like ordinary text.
  let best: MatterKind = BODY_KIND;
  let bestChars = 0;
  for (const k of MATTER_KINDS) {
    const n = chars.get(k) ?? 0;
    if (n > bestChars) [best, bestChars] = [k, n];
  }
  return best;
}

/**
 * The section path at `offset`: every span with `charStart <= offset < charEnd`, top level
 * first, ending at the deepest one. [] when no span holds the offset. Spans nest, so the spans
 * that hold an offset are exactly the deepest one's ancestor chain.
 */
export function sectionPathAt<T extends { charStart: number; charEnd: number; parent: number | null }>(
  sections: readonly T[],
  offset: number,
): T[] {
  let deepest = -1;
  for (let i = 0; i < sections.length; i++) {
    const sec = sections[i];
    if (!sec || sec.charStart > offset) break;
    if (offset < sec.charEnd) deepest = i;
  }
  const path: T[] = [];
  let cur: number | null = deepest < 0 ? null : deepest;
  while (cur !== null) {
    const sec = sections[cur];
    if (!sec) break; // unreachable: cur is a valid index
    path.unshift(sec);
    cur = sec.parent;
  }
  return path;
}

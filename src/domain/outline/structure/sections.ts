// Section spans of a book's extracted text (#695): level, title, parent and range per span, from
// one Outline source placed once (#127). Precedence: PDF outline, else EPUB TOC, else the chapter
// detectors. Pure and SDK-free.

import { scanPageStarts } from "../../book-text/page-offsets.js";
import { detectChapters, type DetectOptions } from "../chapters.js";
import type { EpubToc } from "../epub-toc.js";
import { findTitleLine, type OutlineEntry, type TitleLines } from "../pdf-outline.js";
import { MAX_SECTION_LEVEL } from "../section-depth.js";
import { endAtUnlistedHeadings } from "./section-ends.js";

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
  /**
   * Start of the next section at the same or a higher level (text end for the last); in an EPUB table of
   * contents, earlier at a heading of that level or higher that it leaves out.
   */
  charEnd: number;
  /** Index of the parent span in the same array; null at top level. */
  parent: number | null;
}

/** The spans one Outline source placed, in document order. */
export interface PlacedSections {
  source: SectionSource;
  sections: readonly SectionRange[];
}

/** All spans of one book in document order; `source` is null when no structure was found. */
export interface BookSections {
  source: SectionSource | null;
  sections: SectionRange[];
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
    const chapters = detectChapters(text, { converter: structure.converter }).chapters.map((c) => ({
      title: c.heading,
      level: 1,
      start: c.startChar,
      last: c.startChar,
    }));
    return chapters.length > 0 ? { source: "chapters", placed: chapters } : null;
  };
  const picked = pick();
  if (!picked) return { source: null, sections: [] };
  const nested = nest(text.length, inOrder(picked.placed));
  const sections = picked.source === "epub-toc" ? endAtUnlistedHeadings(text, nested, structure.converter) : nested;
  return { source: picked.source, sections };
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

// PDF outline (bookmarks) → chapter spans (#134). Publisher outlines carry exact chapter
// pages even when the body text never says "Chapter N" — the only structure signal for many
// RU/UK books. Pure and SDK-free: the XML comes from poppler's `pdftohtml -xml` (see
// src/calibre/pdf-outline.ts); pages map to char offsets via the text's `\f` page breaks.

import { markupTags, withoutTags } from "./markup-tags.js";
import { scanPageStarts } from "../book-text/page-offsets.js";
import type { ChapterSpan } from "./chapters.js";
import { isFrontMatterTitle, normalizeTitle as norm } from "./structure/front-matter-titles.js";

/** One outline (bookmark) entry. */
export interface OutlineEntry {
  title: string;
  /** 1-based target page; null when the bookmark's destination didn't resolve to a page. */
  page: number | null;
  /** Nesting depth, 1 = top level. */
  level: number;
}

const ENTITIES: ReadonlyMap<string, string> = new Map([
  ["amp", "&"],
  ["lt", "<"],
  ["gt", ">"],
  ["quot", '"'],
  ["apos", "'"],
  ["nbsp", " "],
]);

/** Decode the XML/HTML entities that show up in outline and TOC titles. */
export function decodeEntities(s: string): string {
  return s.replaceAll(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const cp = e[1] === "x" || e[1] === "X" ? Number.parseInt(e.slice(2), 16) : Number.parseInt(e.slice(1), 10);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10_ff_ff ? String.fromCodePoint(cp) : m;
    }
    return ENTITIES.get(e.toLowerCase()) ?? m;
  });
}

/**
 * Parse the `<outline>` tree of `pdftohtml -xml` output into flat, document-order entries.
 * Tolerant by design — no outline, garbage, or truncated XML yields what could be read
 * (possibly []), never a throw: a broken outline must degrade to the text detectors.
 */
export function parsePdfOutlineXml(xml: string): OutlineEntry[] {
  const out: OutlineEntry[] = [];
  let depth = 0;
  // the open <item> whose title runs to the next </item>; a new <item> replaces an unclosed one
  let item: { attrs: string; bodyStart: number } | null = null;
  // linear tag scan (markup-tags.ts): a hostile outline must not stall the server
  for (const tag of markupTags(xml)) {
    if (tag.name === "outline") {
      if (tag.closing) depth = Math.max(0, depth - 1);
      else if (!tag.attrs.trimEnd().endsWith("/")) depth++; // <outline/> is an empty subtree
    } else if (tag.name === "item" && !tag.closing) {
      item = { attrs: tag.attrs, bodyStart: tag.end };
    } else if (tag.name === "item" && item) {
      const entry = outlineEntry(item.attrs, xml.slice(item.bodyStart, tag.start), depth);
      if (entry) out.push(entry);
      item = null;
    }
  }
  return out;
}

/** One `<item page="N">title</item>` at `depth`; null outside an outline or without a title. */
function outlineEntry(attrs: string, body: string, depth: number): OutlineEntry | null {
  if (depth === 0) return null;
  const pageAttr = /\bpage\s*=\s*"(\d+)"/.exec(attrs);
  const page = pageAttr ? Number(pageAttr[1]) : null;
  const title = decodeEntities(withoutTags(body, "")).replaceAll(/\s+/g, " ").trim();
  return title ? { title, page: page !== null && page >= 1 ? page : null, level: depth } : null;
}

// A chapter list denser than this is not a chapter list: flat outlines that bookmark every
// section (#134 measured 447 and 238 top-level entries) or one entry per page (a scanner's
// "000, 002, 003…" page bookmarks).
export const MAX_CHAPTERS = 150;
const MAX_ENTRIES_PER_PAGE = 0.5;
// Fewer top-level body entries than this means the top level is a wrapper, not chapters: a
// single "Book Title" root, or 2–3 unlabeled parts ("Setup" / "Fundamentals" / "Advanced").
const MIN_TOP_LEVEL = 4;
// Deepest level ever expanded into; deeper bookmarks are subsections in every book measured.
const MAX_LEVEL = 3;

// "Part I", "Part 2: …", "Часть 1.", "Частина II".
export const PART_TITLE = /^\s*(?:part|часть|частина)\s+(?:[IVXLC]+|\d+)\b/i;

/** The fields chapter-level selection reads — shared by PDF outlines and EPUB TOCs (#135). */
interface LeveledTitle {
  title: string;
  level: number;
}

interface OutlineNode<T extends LeveledTitle> {
  entry: T;
  children: OutlineNode<T>[];
}

/** Rebuild the bookmark tree from flat document-order entries (level jumps tolerated). */
function buildTree<T extends LeveledTitle>(entries: T[]): OutlineNode<T>[] {
  const roots: OutlineNode<T>[] = [];
  const stack: OutlineNode<T>[] = [];
  for (const entry of entries) {
    const node: OutlineNode<T> = { entry, children: [] };
    let top = stack.at(-1);
    while (top && top.entry.level >= entry.level) {
      stack.pop();
      top = stack.at(-1);
    }
    (top ? top.children : roots).push(node);
    stack.push(node);
  }
  return roots;
}

// A leading entry that reads like a chapter, never a book title: a number ("1 Introduction",
// "1.", "IV."), a "Chapter/Глава/Розділ/Раздел N" label, or a name books open their body with.
const CHAPTER_NUMBER = /^\s*(?:\d+(?:[.:)]|\s|$)|[ivxlc]+[.:)](?:\s|$))/i;
export const CHAPTER_LABEL = /^\s*(?:chapter|глава|розділ|раздел)\s*(?:\d+|[ivxlc]+)(?:\P{L}|$)/iu;
export const CHAPTER_NAME = /^(?:introduction|intro|prologue|overview|getting started|вступ|введение|пролог)(?: |$)/u;

/** True when a title could be a body chapter, so it is never dropped as a book-title entry. */
function isChapterLike(title: string): boolean {
  return CHAPTER_NUMBER.test(title) || CHAPTER_LABEL.test(title) || CHAPTER_NAME.test(norm(title));
}

// Only a LEADING run of front matter is dropped — the same rule the text detector follows
// (text before the first chapter is front matter, not a span) — so a mid-book "Preface to
// Part II" stays. One leading entry that is neither front matter, a part nor chapter-like
// joins the run when the next entry is front matter: a book-title bookmark ahead of the
// contents (#625) would otherwise stop the drop and keep the whole run as chapters.
function dropLeadingFrontMatter<T>(items: T[], title: (t: T) => string): T[] {
  const [first, second] = items;
  const lead = first !== undefined && second !== undefined ? title(first) : "";
  const tolerated = lead !== "" && !isFrontMatterTitle(lead) && !PART_TITLE.test(lead) && !isChapterLike(lead);
  let i = tolerated && second !== undefined && isFrontMatterTitle(title(second)) ? 1 : 0;
  while (i < items.length) {
    const item = items[i];
    if (item === undefined || !isFrontMatterTitle(title(item))) break;
    i++;
  }
  return items.slice(i);
}

/** Replace each node with its children when `expand` says so (childless nodes stay). */
function expandWhere<T extends LeveledTitle>(
  nodes: OutlineNode<T>[],
  expand: (n: OutlineNode<T>) => boolean,
): OutlineNode<T>[] {
  return nodes.flatMap((n) => (n.children.length > 0 && expand(n) ? n.children : [n]));
}

/**
 * Steps 1–3 of the chapter-level rule (see {@link selectChapterEntries}): the entries at the
 * level that holds the book's chapters, in document order. Format-agnostic — EPUB TOCs use it too.
 */
export function pickChapterLevel<T extends LeveledTitle>(
  entries: T[],
  isPart: (entry: T, children: T[]) => boolean = (e) => PART_TITLE.test(e.title),
): T[] {
  const dropFm = (ns: OutlineNode<T>[]) => dropLeadingFrontMatter(ns, (n) => n.entry.title);
  const parts = (n: OutlineNode<T>) =>
    isPart(
      n.entry,
      n.children.map((c) => c.entry),
    );
  let nodes = dropFm(expandWhere(dropFm(buildTree(entries)), parts));
  while (nodes.length < MIN_TOP_LEVEL) {
    const next = expandWhere(nodes, (n) => n.entry.level < MAX_LEVEL);
    if (next.length === nodes.length) break; // nothing (left) to expand into
    nodes = dropFm(next);
  }
  return nodes.map((n) => n.entry);
}

/**
 * Pick the outline entries that are the book's chapters, or null when no plausible list exists.
 *
 * Rule (documented in docs/SEMANTIC-SEARCH.md):
 * 1. Start from the top level; drop its leading front matter (cover, copyright, preface…),
 *    with one book-title entry right before it (#625).
 * 2. Expand "Part N" / "Часть N" entries into their children, so a top level mixing parts
 *    and chapters ("Chapter 1, Part I, Part II") yields chapters throughout.
 * 3. While fewer than 4 body entries remain (a single book-title root, or 2–3 unlabeled
 *    parts), replace every entry by its children — never below level 3.
 * 4. Reject the result when < 2 entries have pages, or it is implausibly dense
 *    (> 150 entries, or more than one per two pages — flat "every section" outlines).
 */
export function selectChapterEntries(entries: OutlineEntry[], pageCount: number): OutlineEntry[] | null {
  const picked = pickChapterLevel(entries).filter((e) => e.page !== null);
  const maxCount = Math.min(MAX_CHAPTERS, pageCount > 0 ? Math.max(2, pageCount * MAX_ENTRIES_PER_PAGE) : MAX_CHAPTERS);
  if (picked.length < 2 || picked.length > maxCount) return null;
  return picked;
}

/** A half-open char range `[start, end)` of the extracted text. */
export interface TextRange {
  start: number;
  end: number;
}

/** The lines one heading takes: the offsets of its first and last line (equal on one line). */
export interface TitleLines {
  start: number;
  last: number;
}

// "1.2", "3.", "A.1": a section number alone, as pdftotext writes it above a split heading
const SECTION_NUMBER = /^(?:\d+|[A-Z](?=\.\d))(?:\.\d+)*[.:)]?$/;

/**
 * First heading line in `range`: its letters-and-digits form is a prefix of the title (a
 * wrapped "Chapter 1" line above its title counts) or contains the whole title. A line holding
 * only the title's own section number also matches when the next non-empty line completes the
 * title or its beginning, and a line holding another section number never matches. Null when no
 * line does.
 */
export function findTitleLine(text: string, range: TextRange, title: string): TitleLines | null {
  const want = norm(title);
  if (!want) return null;
  const first = title.trim().split(/\s+/)[0] ?? "";
  const number = SECTION_NUMBER.test(first) ? norm(first) : null;
  for (let at = nextLine(text, range); at; at = nextLine(text, { start: at.next, end: range.end })) {
    const line = norm(at.line);
    if (number !== null && SECTION_NUMBER.test(at.line)) {
      if (line !== number) continue; // a page number, or another section's
      const below = nextLine(text, { start: at.next, end: range.end });
      const rest = below ? norm(below.line) : "";
      // a prefix only: a list item's "2." above prose that starts with the title is not a heading
      const joined = `${number} ${rest}`;
      if (below && rest && want.startsWith(joined) && matchesTitle(joined, want)) {
        return { start: at.start, last: below.start };
      }
    }
    if (matchesTitle(line, want)) return { start: at.start, last: at.start };
  }
  return null;
}

/** The first non-empty line of `range`, trimmed, and where the line after it starts. */
function nextLine(text: string, range: TextRange): { start: number; next: number; line: string } | null {
  const { start, end } = range;
  let from = start;
  while (from < end) {
    let nl = text.indexOf("\n", from);
    if (nl === -1 || nl > end) nl = end;
    const line = text.slice(from, nl).trim();
    if (line) return { start: from, next: nl + 1, line };
    from = nl + 1;
  }
  return null;
}

// a prefix match needs some substance so a stray "1" or "a" line doesn't snap
function matchesTitle(line: string, want: string): boolean {
  return line !== "" && ((line.length >= Math.min(6, want.length) && want.startsWith(line)) || line.startsWith(want));
}

/**
 * The bookmark's heading lines on its page, else the page start: a page start is up to a page
 * of running header/footer away from the real heading.
 */
function headingOnPage(
  { text, title }: { text: string; title: string },
  page: TextRange,
  prev: { startChar: number; last: number } | undefined,
): TitleLines {
  // the title line of a split heading is taken: a later bookmark searches below it
  const from = prev && prev.last > prev.startChar ? Math.max(page.start, prev.last + 1) : page.start;
  return findTitleLine(text, { start: from, end: page.end }, title) ?? { start: page.start, last: page.start };
}

/**
 * Map a PDF outline onto chapter spans over the extracted text, or null when the outline
 * is unusable (no plausible chapter level, or < 2 entries survive page mapping) — the
 * caller then falls back to the text detectors. `n` is a 1-based ordinal (outlines carry
 * titles, not chapter numbers); leading front matter is excluded, as in the text detector.
 */
export function outlineChapters(text: string, entries: OutlineEntry[]): ChapterSpan[] | null {
  const pageStarts = scanPageStarts(text);
  // One page and no \f: the text has no page breaks to map onto (e.g. an ebook-convert
  // fallback) — every entry would collapse onto offset 0.
  if (pageStarts.length < 2) return null;
  const picked = selectChapterEntries(entries, pageStarts.length);
  if (picked === null) return null;

  const starts: { heading: string; startChar: number; last: number }[] = [];
  for (const e of picked) {
    const p = e.page;
    if (p === null || p > pageStarts.length) continue; // bookmark past the text's last page
    const pageStart = pageStarts[p - 1];
    if (pageStart === undefined) continue; // unreachable: 1 <= p <= pageStarts.length
    const pageEnd = pageStarts[p] ?? text.length;
    const prev = starts.at(-1);
    const found = headingOnPage({ text, title: e.title }, { start: pageStart, end: pageEnd }, prev);
    // Out-of-order or same-offset bookmarks would yield empty/negative spans — drop them.
    if (prev && found.start <= prev.startChar) continue;
    starts.push({ heading: e.title, startChar: found.start, last: found.last });
  }
  if (starts.length < 2) return null;

  return starts.map((s, i) => ({
    n: i + 1,
    heading: s.heading,
    startChar: s.startChar,
    endChar: starts[i + 1]?.startChar ?? text.length,
  }));
}

// Front-matter boundary for semantic-search demotion (D-016, #18): where a book's body
// starts. The chapter detector's first chapter covers plain-text/PDF books; EPUB
// conversions render title page, copyright, praise and TOC as Markdown headings, so the
// detector sees a "chapter" at char 0 — the leading-heading rules below cover those (#102).

import { pastPageBreaks } from "../../book-text/page-offsets.js";
import { chapterNumber, detectChapters, isNumberedChapterTitle, type DetectOptions } from "../chapters.js";
import { isTocPart } from "../epub-toc.js";
import { pickChapterLevel } from "../pdf-outline.js";
import { isFrontMatterTitle } from "./front-matter-titles.js";
import type { PlacedSections, SectionRange, SectionSource } from "./sections.js";

/** Where the leading front matter ends, and which rule decided it. */
export interface LeadingFrontMatter {
  /** Char offset of the first body heading; 0 = no front matter claimed. */
  end: number;
  /** "anchor" = first-chapter heading; "run" = leading run of short/front-matter sections. */
  rule: "anchor" | "run" | "none";
  /** The heading the body starts at (for evidence/debugging). */
  heading?: string;
}

// A "first chapter" deeper than this is more likely a detector miss than real front matter;
// claiming 20%+ of a book as front matter would demote genuine body content in search.
export const FM_MAX_FRACTION = 0.2;
export const FM_MAX_CHARS = 60_000;
// A section this short (heading to next heading) is a title page, copyright or
// revision-history stub, not body content — real chapter sections run thousands of chars.
export const FM_SHORT_SECTION_CHARS = 2500;
// The run rule only applies to heading-first texts (EPUB→Markdown conversions): the first
// heading must sit this close to the start. PDF text has no headings, and the "# ..."
// lines it does have are code comments deep in the body.
export const FM_FIRST_HEADING_MAX_CHARS = 1500;
// The leading run never spans more sections than this (a TOC rendered as headings can be
// long, but past this we are inside the body).
export const FM_MAX_RUN_SECTIONS = 40;

const ATX = /^(#{1,6})\s+(.+?)\s*#*$/;

interface Heading {
  depth: number;
  title: string;
  start: number;
}

/** Strip Markdown emphasis/escapes that EPUB→Markdown conversion wraps headings in. */
export function cleanHeading(raw: string): string {
  return raw
    .replaceAll(/\\(.)/g, "$1")
    .replaceAll(/[*_]+/g, " ") // "CHAPTER 1**Routing**" → "CHAPTER 1 Routing"
    .replaceAll(/\s+/g, " ")
    .trim()
    .replace(/^\[\s*(.*?)\s*\]$/, "$1"); // "[ 1 ]" chapter-number boxes
}

/** Depth and cleaned title of an ATX heading line; null when it is not one or has no letters/digits. */
function parseAtx(line: string): Pick<Heading, "depth" | "title"> | null {
  const m = ATX.exec(line);
  if (!m) return null;
  const [, hashes = "", rawTitle = ""] = m;
  const title = cleanHeading(rawTitle);
  return /\p{L}|\d/u.test(title) ? { depth: hashes.length, title } : null;
}

/** ATX headings with offsets, fence-aware. */
function scanHeadings(text: string): Heading[] {
  const out: Heading[] = [];
  let inFence = false;
  let start = 0;
  for (let i = 0; i <= text.length; i++) {
    if (i !== text.length && text[i] !== "\n") continue;
    const line = text.slice(start, i).trim();
    if (line.startsWith("```") || line.startsWith("~~~")) inFence = !inFence;
    else if (!inFence) {
      const h = parseAtx(line);
      if (h) out.push({ ...h, start });
    }
    start = i + 1;
  }
  return out;
}

const ROMAN_PART_NUMBERS: ReadonlyMap<string, number> = new Map([
  ["i", 1],
  ["ii", 2],
  ["iii", 3],
  ["iv", 4],
]);

/**
 * Chapter number of a first-chapter-shaped heading: "Chapter 1. X", "Глава 1", "Part I",
 * "1 Meeting Postgres", "1. Promise Basics", a bare "1". Sub-numbering ("1.1 X") is not.
 */
export function anchorNumber(title: string): number | null {
  // "Part I" / "Part 1: Introduction" — chapterNumber knows Часть/Частина but not "Part".
  const part = /^(?:part|часть|частина)\s+(\d{1,2}|[ivx]{1,4})\b/i.exec(title);
  if (part) {
    const [, token = ""] = part;
    return /^\d/.test(token) ? Number(token) : (ROMAN_PART_NUMBERS.get(token.toLowerCase()) ?? null);
  }
  const n = chapterNumber(title);
  if (n !== null) return n;
  if (/^\d{1,2}\.\d/.test(title)) return null;
  const m = /^(\d{1,2})(?:[.:]?\s+\S.*|[.:]?)$/u.exec(title);
  if (!m) return null;
  // A numeric title must look like a heading, not a list item or a page number line.
  return title.length <= 80 ? Number(m[1]) : null;
}

/**
 * Find where heading-structured front matter ends.
 *
 * 1. Anchor: the first chapter-1 heading (decoration-stripped). When it recurs (a TOC
 *    rendered as headings), take the occurrence with the longest distance to the next
 *    chapter-2 heading — the TOC copy sits right before its siblings.
 * 2. Run (heading-first texts only): otherwise walk the leading sections. Short unnamed
 *    sections (< FM_SHORT_SECTION_CHARS) before any named one are title-page stubs;
 *    sections whose title names front matter (EN/RU/UK list) absorb their subsections;
 *    the body starts at the first unnamed section after a named one, or the first long one.
 *
 * Either boundary deeper than min(FM_MAX_FRACTION, FM_MAX_CHARS) is rejected (returns 0).
 */
export function leadingFrontMatter(text: string): LeadingFrontMatter {
  const cap = frontMatterCap(text);
  const hs = scanHeadings(text);
  if (hs.length === 0) return { end: 0, rule: "none" };
  return anchorRule(hs, text, cap) ?? runRule(hs, text, cap);
}

/** Rule 1: the first chapter-1 heading, or null when there is no credible anchor. */
function anchorRule(hs: Heading[], text: string, cap: number): LeadingFrontMatter | null {
  // Only within the cap: a numbered step "1" deep in the body is not the first chapter.
  const ones = hs.filter((h) => h.start <= cap && anchorNumber(h.title) === 1);
  const twos = hs.filter((h) => anchorNumber(h.title) === 2);
  const gap = (h: Heading) => (twos.find((t) => t.start > h.start)?.start ?? text.length) - h.start;
  const best = ones.length > 0 ? ones.reduce((a, b) => (gap(b) > gap(a) ? b : a)) : undefined;
  // A real first chapter runs thousands of chars to chapter 2; a TOC entry or a numbered
  // list item ("**1.** **Transaction Support**") does not.
  if (!best || gap(best) < FM_SHORT_SECTION_CHARS) return null;
  // Part I precedes Chapter 1: start the body at the part heading.
  const part = hs
    .filter((h) => h.start < best.start && /^(?:part|часть|частина)\b/i.test(h.title) && anchorNumber(h.title) === 1)
    .pop();
  const anchor = part && best.start - part.start < FM_SHORT_SECTION_CHARS ? part : best;
  return anchor.start > 0 ? { end: anchor.start, rule: "anchor", heading: anchor.title } : null;
}

/** Rule 2 (heading-first texts only): walk the leading sections for the first body heading. */
function runRule(hs: Heading[], text: string, cap: number): LeadingFrontMatter {
  const none: LeadingFrontMatter = { end: 0, rule: "none" };
  const first = hs[0];
  if (!first || first.start > FM_FIRST_HEADING_MAX_CHARS) return none;

  // Short unnamed sections (title page, half-title) lead, named front matter
  // follows; the body starts at the first unnamed section after a named one, or at the
  // first long unnamed section. Chapter openers can be short too ("Introducing Rust", 600
  // chars before its first subsection), so length alone never extends a run past named FM.
  let seenNamed = false;
  for (let i = 0; i < hs.length && i < FM_MAX_RUN_SECTIONS; i++) {
    const h = hs[i];
    if (!h) break; // unreachable: i < hs.length
    // A section runs to the next heading at the same or a shallower depth.
    const next = hs.slice(i + 1).find((x) => x.depth <= h.depth);
    const len = (next?.start ?? text.length) - h.start;
    if (isFrontMatterTitle(h.title)) {
      seenNamed = true;
      // Named front matter absorbs its deeper subsections.
      i = next ? hs.indexOf(next) - 1 : hs.length;
      continue;
    }
    if (!seenNamed && len < FM_SHORT_SECTION_CHARS) continue;
    if (h.start === 0) return none;
    return h.start <= cap ? { end: h.start, rule: "run", heading: h.title } : none;
  }
  return none;
}

/**
 * Char offset where the book's body starts: everything before it (TOC, praise pages,
 * preface) is front matter. Takes the later of the first detected chapter
 * (PDF outline / numeric / structural) and the heading-structured boundary
 * (`leadingFrontMatter`, #102). Returns 0 — "no front matter claimed" — when neither
 * finds a plausible boundary (both are capped at min(FM_MAX_FRACTION, FM_MAX_CHARS)).
 * Powers the front-matter demotion in semantic search (issue #18).
 */
export function frontMatterEnd(text: string, opts: DetectOptions = {}): number {
  const { chapters } = detectChapters(text, opts);
  return cappedBodyStart(text, chapters[0]?.startChar ?? 0);
}

/** The deepest boundary any rule may claim: min(FM_MAX_FRACTION, FM_MAX_CHARS) of the text. */
function frontMatterCap(text: string): number {
  return Math.min(FM_MAX_FRACTION * text.length, FM_MAX_CHARS);
}

/** The later of a first chapter within the cap and the heading-structured boundary. */
function cappedBodyStart(text: string, first: number): number {
  // A title-page heading at char ~0 is a "chapter" to the structural detector; the
  // heading rules only ever move the boundary later, never earlier.
  return Math.max(first > frontMatterCap(text) ? 0 : first, leadingFrontMatter(text).end);
}

// Numbered children make an EPUB TOC entry a part, as the chapter detector reads TOCs.
const TOC_PART = isTocPart(isNumberedChapterTitle);

/** The first section at the chapter level of an authored source, as the chapter detector picks it. */
function firstChapter(source: SectionSource, sections: readonly SectionRange[]): SectionRange | undefined {
  if (source === "chapters") return sections[0]; // detected chapters are all chapter level
  const picked = source === "epub-toc" ? pickChapterLevel([...sections], TOC_PART) : pickChapterLevel([...sections]);
  return picked[0];
}

/**
 * Where the body starts, from the sections one Outline source placed (#127, ADR-0023): the first
 * chapter-level section (leading front matter dropped, parts expanded, wrapper levels descended),
 * with the cap and the heading rules of {@link frontMatterEnd}. No density veto: a source that
 * placed for the sections places for the Front matter too, so the two never disagree.
 */
export function placedFrontMatterEnd(text: string, placed: PlacedSections): number {
  const end = cappedBodyStart(text, firstChapter(placed.source, placed.sections)?.charStart ?? 0);
  // the heading rules find a heading at the top of a page at its page break: the body starts past it, as a
  // detected section does (#751); an outline's or a table of contents' own places stay
  return placed.source === "chapters" && end > 0 ? pastPageBreaks(text, end) : end;
}

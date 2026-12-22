// Chapter-structure detector: maps a book's extracted plain text to chapter spans
// (number, heading, char offsets) plus a table-of-contents flag. Powers the `structure`
// mode of calibre_get_content and the calibre-distill skill's chapter walk.
//
// Ported from virgiliojr94/book-to-skill book_to_skill/utils.py (MIT) with Cyrillic
// extensions — their detector has no RU/UK support (глава/часть/раздел, оглавление/
// содержание) and returns only counts; we add those languages and return char offsets so
// callers can seek to a chapter start via a content cursor.
//
// A PDF's own outline (bookmarks) or an EPUB's authored TOC outranks all text heuristics
// when it is usable (#134, #135).

import { EXPLICIT_CHAPTER, chapterNumber } from "./structure/chapter-numbers.js";
import { type EpubToc, epubTocChapters } from "./epub-toc.js";
import { type OutlineEntry, outlineChapters } from "./pdf-outline.js";

export { chapterNumber } from "./structure/chapter-numbers.js";

/** Whether a title is a numbered chapter ("Chapter 3", "Глава 3."): what makes an EPUB TOC entry a part. */
export const isNumberedChapterTitle = (title: string): boolean => chapterNumber(title) !== null;

/** One detected chapter as a span over the extracted text. */
export interface ChapterSpan {
  /** Chapter number (explicit "Chapter N"), or a 1-based ordinal for structural/outline headings. */
  n: number;
  /** The heading line, trimmed. */
  heading: string;
  /** Char offset where the chapter starts: its heading line, past any page breaks before the heading. */
  startChar: number;
  /** Char offset where the next chapter starts (text end for the last chapter). */
  endChar: number;
}

export interface StructureResult {
  chapters: ChapterSpan[];
  hasToc: boolean;
  /**
   * Which strategy produced `chapters`: the PDF outline (bookmarks), the EPUB TOC
   * (nav.xhtml / NCX), numeric headings, structural (Markdown) headings, or none.
   */
  detector: "pdf-outline" | "epub-toc" | "numeric" | "structural" | "none";
}

export interface DetectOptions {
  /** PDF outline entries (from the extractor); used when they yield a plausible chapter list. */
  outline?: OutlineEntry[];
  /** EPUB TOC + spine anchors (from the extractor); used when they yield a plausible chapter list. */
  epubToc?: EpubToc;
}

// Table-of-contents header lines, whole-line anchored so an inline "the contents of this
// chapter" never matches. EN/ES/PT/CJK/FR/DE/IT/NL + Cyrillic (ru: оглавление/содержание,
// uk: зміст).
const TOC_HEADERS = [
  "table of contents",
  "contents",
  "índice",
  "sumário",
  "目录",
  "目錄",
  "目次",
  "table des matières",
  "inhaltsverzeichnis",
  "indice",
  "sommario",
  "inhoudsopgave",
  "оглавление",
  "содержание",
  "зміст",
];
const escapeRe = (s: string) => s.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
const TOC_PATTERN = new RegExp(`^\\s*(?:${TOC_HEADERS.map(escapeRe).join("|")})\\s*$`, "im");

// ATX heading ("# Title", "== Section"); required space distinguishes AsciiDoc "== X"
// from an RST underline "=====" (no space, ignored). Setext underline: a full row of
// "=" (level 1) or "-" (level 2), length >= 2.
const ATX_HEADING = /^(#{1,6}|={1,6})\s+(.+?)\s*#*$/;
const SETEXT_UNDERLINE = /^(={2,}|-{2,})$/;

/** A structural (Markdown/AsciiDoc) heading occurrence with its depth and offset. */
interface StructHeading {
  depth: number;
  title: string;
  heading: string;
  startChar: number;
}

interface LineInfo {
  text: string;
  start: number;
}

/** Setext heading: an underline directly under a title line at least as long as the underline. */
function setextHeading(s: string, prev: LineInfo | null): StructHeading | null {
  if (!prev || !prev.text) return null;
  if (!SETEXT_UNDERLINE.test(s) || SETEXT_UNDERLINE.test(prev.text) || s.length < prev.text.length) return null;
  return {
    depth: s.startsWith("=") ? 1 : 2,
    title: prev.text.toLowerCase(),
    heading: prev.text,
    startChar: prev.start,
  };
}

/** ATX heading from a regex match; rejects empty, bare-digit-led ("## 5 Setup") and all-punctuation titles. */
function atxHeading(m: RegExpExecArray, start: number): StructHeading | null {
  const [, hashes = "", rawTitle = ""] = m;
  const title = rawTitle.trim();
  if (!title || /^\d/.test(title) || !/\w/u.test(title)) return null;
  return { depth: hashes.length, title: title.toLowerCase(), heading: title, startChar: start };
}

/** Every ATX/setext structural heading with its offset. Fence-aware. */
function collectStructHeadings(lineStarts: LineInfo[]): StructHeading[] {
  const found: StructHeading[] = [];
  let inFence = false;
  let prev: LineInfo | null = null;

  for (const { text: raw, start } of lineStarts) {
    const s = raw.trim();
    if (s.startsWith("```") || s.startsWith("~~~")) {
      inFence = !inFence;
      prev = null;
      continue;
    }
    if (inFence) {
      prev = null;
      continue;
    }
    const setext = setextHeading(s, prev);
    if (setext) {
      found.push(setext);
      prev = null;
      continue;
    }
    const m = ATX_HEADING.exec(s);
    if (m) {
      const atx = atxHeading(m, start);
      if (atx) found.push(atx);
      prev = null;
      continue;
    }
    prev = { text: s, start };
  }
  return found;
}

/**
 * Collect ATX/setext structural headings with offsets, then keep the shallowest depth
 * with >= 2 distinct titles (the real chapter level in a "# Book / ## Chapter" layout);
 * fall back to all headings for a thin doc. Fence-aware; rejects bare-digit and
 * punctuation-only titles. Runs only when numeric detection found nothing.
 */
function structuralChapters(lineStarts: LineInfo[]): StructHeading[] {
  const found = collectStructHeadings(lineStarts);
  if (found.length === 0) return [];

  // Group by depth, counting distinct titles; pick the shallowest with >= 2 distinct.
  const byDepth = new Map<number, StructHeading[]>();
  for (const h of found) {
    const arr = byDepth.get(h.depth) ?? [];
    arr.push(h);
    byDepth.set(h.depth, arr);
  }
  for (const [, arr] of [...byDepth].sort((a, b) => a[0] - b[0])) {
    const distinct = new Set(arr.map((h) => h.title));
    if (distinct.size >= 2) return dedupeByTitle(arr);
  }
  // Thin doc: no depth has >= 2 distinct titles → keep every heading (offset order).
  return dedupeByTitle(found.slice().sort((a, b) => a.startChar - b.startChar));
}

/** Keep the first occurrence of each distinct title, sorted by offset. */
function dedupeByTitle(headings: StructHeading[]): StructHeading[] {
  const seen = new Set<string>();
  const out: StructHeading[] = [];
  for (const h of headings.slice().sort((a, b) => a.startChar - b.startChar)) {
    if (seen.has(h.title)) continue;
    seen.add(h.title);
    out.push(h);
  }
  return out;
}

// How far below a bare "Chapter N" line we look for its title (blank lines between
// the number and the title are normal in pdftotext output of LaTeX/DocBook books).
const TITLE_LOOKAHEAD_LINES = 4;

/** True when a heading line is just the chapter word + number, with no title text. */
function isBareHeading(heading: string): boolean {
  const m = EXPLICIT_CHAPTER.exec(heading);
  return m !== null && !/\p{L}/u.test(m[2] ?? "");
}

/** ToC-entry shape: a dot leader or a trailing standalone page number. */
function isTocLike(heading: string): boolean {
  return /\.{3,}/.test(heading) || /\s\d{1,4}$/.test(heading.trim());
}

/**
 * Enrich a bare "Chapter N" heading with the title printed on a following line (#29):
 * PDFs typeset the number and the title as separate lines, so the matched line alone
 * is a placeholder. Keeps the heading as-is when no title-like line is found nearby.
 */
function enrichHeading(heading: string, lines: LineInfo[], lineIdx: number): string {
  if (!isBareHeading(heading)) return heading;
  for (let i = lineIdx + 1; i <= lineIdx + TITLE_LOOKAHEAD_LINES && i < lines.length; i++) {
    const t = lines[i]?.text.trim() ?? ""; // i < lines.length, so never undefined
    if (!t) continue; // skip blanks between number and title
    // Title-like: short, has letters, not itself a heading, not a ToC dot-leader/page number.
    const titleLike = t.length <= 80 && /\p{L}/u.test(t) && chapterNumber(t) === null && !/^[\d.\s·…]+$/.test(t);
    return titleLike ? `${heading.replace(/[.:\-—–\s]+$/, "")} — ${t}` : heading;
  }
  return heading;
}

/** Split `text` into lines carrying each line's char offset (handles \n and \r\n). */
function lineOffsets(text: string): LineInfo[] {
  const lines: LineInfo[] = [];
  let start = 0;
  for (let i = 0; i <= text.length; i++) {
    if (i === text.length || text[i] === "\n") {
      lines.push({ text: text.slice(start, i), start });
      start = i + 1;
    }
  }
  return lines;
}

/**
 * 0. Publisher structure first — the PDF outline or the EPUB TOC: real titles, and it works
 * for books whose body never says "Chapter N". Null when absent or implausible (see
 * outlineChapters / epubTocChapters), so the text heuristics run.
 */
function authoredChapters(text: string, opts: DetectOptions): Pick<StructureResult, "chapters" | "detector"> | null {
  if (opts.outline && opts.outline.length > 0) {
    const chapters = outlineChapters(text, opts.outline);
    if (chapters) return { chapters, detector: "pdf-outline" };
  }
  if (opts.epubToc && opts.epubToc.entries.length > 0) {
    const chapters = epubTocChapters(text, opts.epubToc, isNumberedChapterTitle);
    if (chapters) return { chapters, detector: "epub-toc" };
  }
  return null;
}

interface Occurrence {
  n: number;
  heading: string;
  startChar: number;
}

type ChosenHeading = Pick<Occurrence, "heading" | "startChar">;

/** Every numeric heading occurrence, in text order. */
function collectOccurrences(lines: LineInfo[]): Occurrence[] {
  const occ: Occurrence[] = [];
  for (const [li, line] of lines.entries()) {
    const n = chapterNumber(line.text);
    if (n !== null) occ.push({ n, heading: enrichHeading(line.text.trim(), lines, li), startChar: line.start });
  }
  return occ;
}

/**
 * For each distinct number keep the largest-body occurrence. Body of occurrence i = distance
 * to the next heading occurrence (ToC lines cluster → tiny bodies; real chapters → large bodies).
 */
function largestBodyPerNumber(occ: Occurrence[], textLength: number): Map<number, ChosenHeading> {
  const best = new Map<number, ChosenHeading>();
  const bestBody = new Map<number, number>();
  for (const [i, o] of occ.entries()) {
    const next = occ[i + 1];
    const len = (next ? next.startChar : textLength) - o.startChar;
    const prevLen = bestBody.get(o.n);
    if (prevLen === undefined || len > prevLen) {
      bestBody.set(o.n, len);
      best.set(o.n, { heading: o.heading, startChar: o.startChar });
    }
  }
  return best;
}

/**
 * A bare "Chapter N" winner may be a per-page running header repeated mid-chapter,
 * out-bodying the real titled heading just above it (#29, book 911 ch.11). Walk left
 * through the same-number run for the nearest titled occurrence — that line is the
 * chapter's true start. ToC-style lines (dot leaders / trailing page number) and
 * near-adjacent lines (< 500 chars — a ToC entry right above a body heading) don't count.
 */
function preferTitledHeadings(best: Map<number, ChosenHeading>, occ: Occurrence[]): void {
  for (const [n, chosen] of best) {
    if (!isBareHeading(chosen.heading)) continue;
    let k = occ.findIndex((o) => o.n === n && o.startChar === chosen.startChar) - 1;
    let t = occ[k];
    while (t && t.n === n && isBareHeading(t.heading)) {
      k--;
      t = occ[k];
    }
    if (t && t.n === n && !isTocLike(t.heading) && chosen.startChar - t.startChar >= 500) {
      best.set(n, { heading: t.heading, startChar: t.startChar });
    }
  }
}

// pdftotext writes the page break `\f` at the start of the next page's first line, and a page break belongs to
// the page it ends, so a section that starts at that line would open the page before its heading (#751).
const LEADING_PAGE_BREAKS = /[^\S\n]*\f/y;

function pastPageBreaks(text: string, lineStart: number): number {
  LEADING_PAGE_BREAKS.lastIndex = lineStart;
  return LEADING_PAGE_BREAKS.test(text) ? LEADING_PAGE_BREAKS.lastIndex : lineStart;
}

/** Spans of the chosen headings, in offset order: each starts on its heading's page and ends where the next starts. */
function toSpans(text: string, headings: readonly Occurrence[]): ChapterSpan[] {
  const starts = headings.map((h) => pastPageBreaks(text, h.startChar));
  return headings.map(({ n, heading, startChar }, i) => ({
    n,
    heading,
    startChar: starts[i] ?? startChar,
    endChar: starts[i + 1] ?? text.length,
  }));
}

/** Numeric-heading chapters: one span per distinct number, ordered by offset. */
function numericChapters(text: string, occ: Occurrence[]): ChapterSpan[] {
  const best = largestBodyPerNumber(occ, text.length);
  preferTitledHeadings(best, occ);
  const picked = [...best.entries()].map(([n, v]) => ({ n, ...v })).sort((a, b) => a.startChar - b.startChar);
  return toSpans(text, picked);
}

/**
 * Detect chapter spans and ToC presence in extracted book text.
 *
 * A usable PDF outline (`opts.outline`, ≥ 2 plausible entries) wins over every text
 * heuristic — detector "pdf-outline" (#134, D-020); so does a usable EPUB TOC
 * (`opts.epubToc`) — detector "epub-toc" (#135).
 * Numeric headings ("Chapter N" / "Глава N") are preferred; a chapter number can recur
 * (a ToC entry and the body heading), so for each distinct number we keep the occurrence
 * with the largest body — the real chapter, not the ToC line. Text before the first kept
 * chapter is front matter (excluded from spans, but its ToC flag is kept). When no numeric
 * headings exist, fall back to structural Markdown/AsciiDoc headings.
 */
export function detectChapters(text: string, opts: DetectOptions = {}): StructureResult {
  const hasToc = TOC_PATTERN.test(text.slice(0, 30_000));

  const authored = authoredChapters(text, opts);
  if (authored) return { ...authored, hasToc };
  const lines = lineOffsets(text);

  const occ = collectOccurrences(lines);
  if (occ.length > 0) return { chapters: numericChapters(text, occ), hasToc, detector: "numeric" };

  // Structural fallback (Markdown/AsciiDoc headings → sequential ordinals).
  const struct = structuralChapters(lines);
  if (struct.length > 0) {
    const numbered = struct.map(({ heading, startChar }, i) => ({ n: i + 1, heading, startChar }));
    return { chapters: toSpans(text, numbered), hasToc, detector: "structural" };
  }

  return { chapters: [], hasToc, detector: "none" };
}

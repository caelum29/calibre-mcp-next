// Finds the place of each Figure in the Book text and writes Figure markers, `[image #N: page P, "caption"]` lines,
// into a text. Markers go only into the text the Index sees, never into Book text (ADR-0061). Ported from the Old
// server's src/domain/figures/markers.ts.

import { characterClean } from "../book-text/normalise.js";
import type { Insertion } from "../book-text/offset-map.js";
import { scanPageStarts } from "../book-text/page-offsets.js";
import { canonicalLabel, matchBareLabel, matchCaptionElement, matchCaptionLine } from "./captions.js";
import type { FigureEntry } from "./inventory.js";

/** One placed marker; offsets index into the RETURNED (marker-injected) text. */
interface FigureMarker {
  /** The Figure index. */
  index: number;
  /** Marker start offset in the returned text (the `[` of `[image`). */
  charOffset: number;
  page: number;
  caption: string;
}

export interface MarkedText {
  text: string;
  markers: FigureMarker[];
  /** Captioned Figures no marker could be placed for (the Caption is absent from this text). */
  unplaced: number;
  /** Each marker line as an insertion into the input text, for offset maps. */
  insertions: Insertion[];
}

/** Keeps the marker line short: the Caption is a pointer, not the payload. */
const MARKER_CAPTION_MAX = 120;

/** Render one marker line; only a PDF's pages mean anything to a reader. */
export function formatMarker(
  { index, page, caption }: { index: number; page: number; caption: string },
  format: string,
): string {
  const cap = truncate(collapseWs(caption), MARKER_CAPTION_MAX);
  const pagePart = format === "pdf" ? ` page ${page},` : "";
  return `[image #${index}:${pagePart} "${cap}"]`;
}

/** What an entry is placed by. */
type PlaceableEntry = Pick<FigureEntry, "index" | "page" | "captioned" | "label" | "caption">;

/** Where a captioned entry stands in a text. */
export interface Placement {
  entry: PlaceableEntry;
  /** Offset of its caption line, or of its page. */
  at: number;
  /** The Caption as that place shows it. */
  caption: string;
}

/**
 * The place of each captioned entry, in text order: its caption line first, then the start of its PDF page, else
 * none, never a guess. Each caption line anchors at most one Figure, so a book with two "Figure 2.1" captions (bad
 * numbering exists) keeps document order.
 */
export function placeFigures(text: string, entries: readonly PlaceableEntry[], format: string): Placement[] {
  // pdftotext output is plain text (a `*` or `_` there is literal); everything else is ebook-convert's Markdown
  const lines = scanCaptionLines(text, format !== "pdf");
  const pageStarts = format === "pdf" ? scanPageStarts(text) : [];
  const placements: Placement[] = [];
  let cursor = 0; // next candidate line: matches never go backwards in document order
  for (const entry of entries) {
    if (!entry.captioned) continue;
    const hit = findCaptionLine({ lines, from: cursor, pageStarts }, entry);
    if (hit) {
      cursor = hit.index + 1;
      // a Caption read from the layout isn't on the line's neighbour: show the label and the inventory's text
      const caption = hit.byPage ? `${hit.line.own} ${entry.caption ?? ""}` : hit.line.text;
      placements.push({ entry, at: hit.line.start, caption: characterClean(caption) });
      continue;
    }
    const pageStart = pageStarts[entry.page - 1];
    if (pageStart !== undefined) {
      placements.push({ entry, at: pageStart, caption: characterClean(composeCaption(entry)) });
    }
  }
  return placements.toSorted((a, b) => a.at - b.at || a.entry.index - b.entry.index);
}

/** Inject a marker line above each captioned Figure's place. Uncaptioned entries get none. */
export function injectFigureMarkers(
  text: string,
  inventory: { entries: readonly PlaceableEntry[] },
  format: string,
): MarkedText {
  const placements = placeFigures(text, inventory.entries, format);
  const captioned = inventory.entries.filter((e) => e.captioned).length;
  const parts: string[] = [];
  const markers: FigureMarker[] = [];
  const insertions: Insertion[] = [];
  let last = 0;
  let shift = 0;
  for (const { entry, at, caption } of placements) {
    const { index, page } = entry;
    const line = `${formatMarker({ index, page, caption }, format)}\n`;
    parts.push(text.slice(last, at), line);
    markers.push({ index, charOffset: at + shift, page, caption: truncate(collapseWs(caption), MARKER_CAPTION_MAX) });
    insertions.push({ at, length: line.length });
    last = at;
    shift += line.length;
  }
  parts.push(text.slice(last));
  return { text: parts.join(""), markers, unplaced: captioned - placements.length, insertions };
}

interface CaptionLine {
  start: number;
  /** In the form labels are compared in. */
  label: string;
  text: string;
  /** Caption text after the label (the pattern's text group). */
  captionText: string;
  /** The line after it: a wrapped caption's continuation. */
  nextLine: string;
  /** A label-only head ("Figure 1.5" alone): its caption text may sit elsewhere on the page. */
  bare: boolean;
  /** The line itself, without the next line a label-only head borrows. */
  own: string;
}

/** Scan all lines that look like captions, with their start offsets in `text`. */
function scanCaptionLines(text: string, markdown: boolean): CaptionLine[] {
  const found: CaptionLine[] = [];
  let start = 0;
  const rawLines = text.split("\n");
  for (const [i, raw] of rawLines.entries()) {
    const line = captionLine(raw, (rawLines[i + 1] ?? "").trim(), markdown);
    if (line) found.push({ start, ...line });
    start += raw.length + 1;
  }
  return found;
}

/** One line read as a caption line, or undefined when it is none. */
function captionLine(raw: string, nextLine: string, markdown: boolean): Omit<CaptionLine, "start"> | undefined {
  const own = withoutEmphasis(raw.replace(/^[\s>#]+/, ""), markdown).trim();
  // A Markdown heading is ebook-convert's rendering of a caption-only element (`<h5>Figure 1.1 Text</h5>`), and a
  // line wholly in emphasis is a paragraph styled as a caption: both are trusted without a separator. White space is
  // collapsed first, as the relaxed form needs no emphasis gap and the gaps would count against the length limit.
  const trusted = markdown && (/^\s*#/.test(raw) || /^\s*[*_].*[*_]\s*$/.test(raw));
  const head = (trusted ? matchCaptionElement(collapseWs(own)) : matchCaptionLine(own)) ?? matchBareLabel(own);
  if (!head) return undefined;
  const { text } = head;
  const label = canonicalLabel(head.label);
  // a label-only head has its caption text on the next line, so compare that
  return text === ""
    ? { label, text: `${own} ${nextLine}`, captionText: nextLine, nextLine: "", bare: true, own }
    : { label, text: own, captionText: text, nextLine, bare: false, own };
}

/**
 * A line of ebook-convert's Markdown without its emphasis; a line of plain text stays as it is, because `_` and `*`
 * are literal there ("rope_spool, anchor_chain"). An emphasised span becomes a wide gap: `**Figure 1.1** Text` ends
 * the bold where a separator would sit, and the gap makes the caption pattern match it.
 */
function withoutEmphasis(line: string, markdown: boolean): string {
  if (!markdown) return line;
  return (
    line
      // inline code is literal: `painted_new_wooden` must not pair `_new_` as emphasis
      .replaceAll(/`([^`]*)`/g, (_, code: string) => code.replaceAll(/[*_]/g, String.raw`\$&`))
      // an escaped `\_` or `\*` is literal text, never an emphasis edge
      .replaceAll(/(?<!\\)[*_]{1,2}((?:\\[*_]|[^*_])+?)(?<!\\)[*_]{1,2}/g, "$1  ")
      // what stayed unpaired: an italic around a bold label, and the `****` inline code inside bold leaves
      .replaceAll(/(?<!\\)[*`]+/g, "")
  );
}

/** Where to look for a Figure's caption line. */
interface CaptionLines {
  lines: CaptionLine[];
  /** The first line not taken by an earlier Figure. */
  from: number;
  /** Empty for a Format without pages. */
  pageStarts: number[];
}

/**
 * Find the caption line of one Figure at or after `from`. The label must match, and the line must hold the head of
 * the inventory's Caption: an in-text reference never carries the caption's words. A line whose caption text is a
 * solid prefix of the Caption counts too. On a PDF a label-only head on the Figure's own page anchors it as well:
 * its Caption was read from the page's layout, beside or below the label, where the text puts it lines away.
 */
function findCaptionLine(
  { lines, from, pageStarts }: CaptionLines,
  entry: PlaceableEntry,
): { index: number; line: CaptionLine; byPage: boolean } | undefined {
  const label = canonicalLabel(entry.label ?? "");
  const full = comparable(entry.caption ?? "");
  // head = the first 30 characters of the cleaned Caption, compared without white space
  const head = comparable(collapseWs(characterClean(entry.caption ?? "")).slice(0, 30));
  const labelled = lines.flatMap((line, index) => (index >= from && line.label === label ? [{ line, index }] : []));
  const byText = labelled.find(({ line }) => comparable(line.text).includes(head) || isCaptionPrefix(line, full));
  if (byText) return { ...byText, byPage: false };
  // +1: a page's first line starts on the form feed that opens the page
  const byPage = labelled.find(({ line }) => line.bare && pageOf(line.start + 1, pageStarts) === entry.page);
  return byPage && { ...byPage, byPage: true };
}

/** 1-based page holding text offset `at` (`pageStarts[k]` is where page k+1 begins); 0 without pages. */
function pageOf(at: number, pageStarts: number[]): number {
  return pageStarts.findLastIndex((start) => start <= at) + 1;
}

/** Shortest line caption trusted as a prefix match: a shorter one is too generic to anchor on. */
const PREFIX_MIN = 12;

function isCaptionPrefix(line: CaptionLine, fullComparable: string): boolean {
  const own = comparable(line.captionText);
  if (own.length >= PREFIX_MIN && fullComparable.startsWith(own)) return true;
  // The inventory joins wrapped captions, so a first line shorter than the minimum still anchors once its
  // continuation is counted. Either side may run longer: the two extractors break lines in different places.
  const joined = comparable(`${line.captionText} ${line.nextLine}`);
  if (own.length === 0 || joined.length < PREFIX_MIN || fullComparable.length < PREFIX_MIN) return false;
  return fullComparable.startsWith(joined) || joined.startsWith(fullComparable);
}

/**
 * The form captions are compared in: the character rules of the Book text, which the inventory's Caption has not
 * passed, then no white space, lower case, and no backslashes or hyphens (a compound's hyphen at a line end is
 * joined away in the text and kept in the inventory).
 */
function comparable(s: string): string {
  return characterClean(s)
    .replaceAll(/\s+/g, "")
    .replaceAll(/[\\\-\u2010\u2011]/g, "")
    .toLowerCase();
}

/** The Caption of a marker at a page start, where no line shows it. */
function composeCaption(entry: PlaceableEntry): string {
  return [entry.label ?? "", entry.caption ?? ""].filter((s) => s.length > 0).join(". ");
}

// A marker Caption's head: an optional label word, the label, its separator. Anchored at the start, so that a label
// never matches inside another (`1` in `Fig. 11`, `1.1`).
const CAPTION_HEAD =
  /^(\s*(?:(?:Figure|FIGURE|Fig\.|Рис(?:унок)?|рис(?:унок)?)\.?\s?)?)(\d+(?:[-–.,]\d+)*[a-z]?)((?:\s?[–—-]|[.:])?)/u;

/**
 * The Caption an Index row stores and embeds: the marker's printed label head (`Fig. 1.`) with the inventory's whole
 * Caption. The marker alone has only the first printed line, which a two-column wrap leaves three words long
 * (calibre-mcp #428). The marker's Caption stays when the inventory has no text or the labels differ.
 */
export function indexedFigureCaption(
  markerCaption: string,
  entry: Pick<FigureEntry, "label" | "caption"> | undefined,
): string {
  const text = collapseWs(entry?.caption ?? "");
  const label = entry?.label ?? "";
  if (text === "" || label === "") return markerCaption;
  const [, word = "", printed = "", separator = ""] = CAPTION_HEAD.exec(markerCaption) ?? [];
  if (canonicalLabel(printed) !== canonicalLabel(label)) return markerCaption;
  return `${word.trimStart()}${printed}${separator} ${text}`;
}

function collapseWs(s: string): string {
  return s.replaceAll(/\s+/g, " ").trim();
}

function truncate(s: string, max: number): string {
  return s.length <= max ? s : `${s.slice(0, max - 1)}…`;
}

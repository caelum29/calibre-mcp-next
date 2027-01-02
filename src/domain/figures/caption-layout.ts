// Recovers the Caption of a bare Figure label from the page's geometry: many PDFs set the text apart from its label,
// beside it or in a narrow column below it, where the plain text scan cannot pair them. Reads what
// `pdftotext -bbox-layout` prints. Ported from the Old server's src/domain/figures/caption-layout.ts.

import { decodePlainEntities } from "../book-text/plain-entities.js";
import { markupTags } from "../outline/markup-tags.js";
import {
  ADMONITION,
  canonicalLabel,
  type Caption,
  CAPTION_MAX,
  FIGURE_WORD,
  joinLine,
  markCut,
  PAGE_LIST_TAIL,
  PUA_LEAD,
} from "./captions.js";

/** A rectangle in PDF points, origin top-left. */
interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** One word of `pdftotext -bbox-layout`. */
interface BboxWord extends Box {
  text: string;
}

/** One text line of `pdftotext -bbox-layout`. */
interface LayoutLine extends Box {
  /** Ordinal of the layout block the line belongs to: poppler's paragraph grouping. */
  block: number;
  words: BboxWord[];
  text: string;
}

export interface LayoutPage {
  lines: LayoutLine[];
}

const BOX = /xMin="([\d.-]+)"\s+yMin="([\d.-]+)"\s+xMax="([\d.-]+)"\s+yMax="([\d.-]+)"/;

function boxOf(attrs: string): Box | undefined {
  const [, x0, y0, x1, y1] = BOX.exec(attrs) ?? [];
  return y1 === undefined ? undefined : { x0: Number(x0), y0: Number(y0), x1: Number(x1), y1: Number(y1) };
}

/** The lines of one `<page>` element. */
function parsePage(xml: string): LayoutPage {
  const lines: LayoutLine[] = [];
  let block = 0;
  let line: (Box & { words: BboxWord[] }) | undefined;
  for (const { name, closing, attrs, end } of markupTags(xml)) {
    if (name === "block" && closing) block++;
    if (name === "line") {
      if (closing && line && line.words.length > 0) {
        lines.push({ ...line, block, text: line.words.map((w) => w.text).join(" ") });
      }
      const box = closing ? undefined : boxOf(attrs);
      line = box && { ...box, words: [] };
    }
    if (name === "word" && !closing) {
      const box = boxOf(attrs);
      if (box) line?.words.push({ ...box, text: decodePlainEntities(xml.slice(end, xml.indexOf("<", end))) });
    }
  }
  return { lines };
}

/**
 * Parse `pdftotext -bbox-layout` output into lines, for the wanted 1-based pages only: a whole book is about 20 MB
 * of XML, and most pages are never looked at. `firstPage` is the `-f` the run started at.
 */
export function parseBboxLayout(html: string, wanted: ReadonlySet<number>, firstPage = 1): Map<number, LayoutPage> {
  const pages = new Map<number, LayoutPage>();
  let page = firstPage;
  for (let open = html.indexOf("<page "); open !== -1; page++) {
    const close = html.indexOf("</page>", open);
    if (close === -1) break;
    if (wanted.has(page)) pages.set(page, parsePage(html.slice(open, close)));
    open = html.indexOf("<page ", close);
  }
  return pages;
}

/** Pages with a label-only Caption: the only ones worth a layout pass. */
export function labelOnlyPages(captions: readonly Caption[]): number[] {
  return [...new Set(captions.flatMap((c) => (c.text === "" ? [c.page] : [])))].sort((a, b) => a - b);
}

/**
 * Fill label-only Captions from page layout where it can be read safely; everything else passes through unchanged (a
 * page missing from `layout` stays label-only).
 */
export function recoverLabelOnlyCaptions(captions: Caption[], layout: ReadonlyMap<number, LayoutPage>): Caption[] {
  return captions.map((c) => {
    if (c.text !== "") return c;
    const page = layout.get(c.page);
    const text = page ? recoverCaptionText(page, c.label) : null;
    return text ? { ...c, text } : c;
  });
}

const KEYWORD = /^(?:Figure|FIGURE|Fig\.|Рис\.?|Рисунок|рис\.?|рисунок)$/u;
const FUSED_RU = /^[Рр]ис\.(\S+)$/u;
// Widest gap on the label's own line, in label heights: publishers set 8 to 10 pt (about 1.2 to 1.5 heights); a
// gutter to the next column is far wider.
const SAME_LINE_GAP_MAX = 3;
// Caption text shares the label's type size; labels inside a diagram are often smaller, body text larger. Loose on
// purpose: some books set the label bold, one point up.
const HEIGHT_RATIO_MIN = 0.75;
const HEIGHT_RATIO_MAX = 1.3;
/** A wrapped caption's next line starts within this much of its first line's left edge. */
const ALIGN_TOLERANCE = 3;
/** Most lines a recovered caption may span: narrow side columns wrap every 2 or 3 words. */
const MAX_LINES = 20;

/**
 * Caption text for `label` from one page's layout, or null when it can't be read safely.
 * The anchor is a line that holds only the label. Two shapes count as its caption:
 * - same baseline: the nearest line to the anchor's right, within a short gap, plus the lines wrapped under it in its
 *   block;
 * - column below: a narrow run of lines right under the label, flush with its left or right edge.
 * Text of the diagram near the label sits on other baselines or in other blocks, and the result must still read as
 * caption text (`besideShape`, `columnShape`), so stray labels stay null. Anchors that read differently are
 * ambiguous, so null.
 */
export function recoverCaptionText(page: LayoutPage, label: string): string | null {
  const results = new Set<string>();
  for (const anchor of page.lines.filter((l) => isLabelLine(l, label))) {
    const beside = sameBaselineText(page, anchor);
    const below = blockBelowText(page, anchor);
    const text = (beside && finish(beside, besideShape)) ?? (below && finish(below, columnShape));
    if (text) results.add(text);
  }
  const [only] = results;
  return results.size === 1 && only !== undefined ? only : null;
}

/** True when the line is just `keyword label` (an optional trailing `.`/`:` allowed). */
function isLabelLine(line: LayoutLine, label: string): boolean {
  const words = line.words.flatMap(({ text }) => (/^[.:–—-]$/u.test(text) ? [] : [text]));
  const want = printedLabel(label);
  const [first = "", second = ""] = words;
  if (words.length === 1) {
    const fused = FUSED_RU.exec(first);
    return !!fused && printedLabel(fused[1] ?? "") === want;
  }
  return words.length === 2 && KEYWORD.test(first) && printedLabel(second) === want;
}

function sameBaselineText(page: LayoutPage, anchor: LayoutLine): LayoutLine[] | null {
  const h = height(anchor);
  let best: LayoutLine | null = null;
  for (const line of page.lines) {
    if (line === anchor || line.x0 < anchor.x1 - 1) continue;
    const overlap = Math.min(line.y1, anchor.y1) - Math.max(line.y0, anchor.y0);
    if (overlap < 0.5 * Math.min(h, height(line))) continue;
    if (line.x0 - anchor.x1 > SAME_LINE_GAP_MAX * h || !similarSize(line, anchor)) continue;
    if (!best || line.x0 < best.x0) best = line;
  }
  // the caption's own wrapped lines follow it in its block
  return best && [best, ...continuation(page, best, anchor.x0)];
}

// A side column is a few label widths wide at most; a paragraph under the label has the full text width.
const COLUMN_WIDTH_MAX = 3.5;

function blockBelowText(page: LayoutPage, anchor: LayoutLine): LayoutLine[] | null {
  const h = height(anchor);
  const maxWidth = COLUMN_WIDTH_MAX * (anchor.x1 - anchor.x0);
  // which label edges the line is flush with: bit 1 = left, bit 2 = right, 0 = neither
  const flush = (line: LayoutLine): number => {
    if (line.x1 - line.x0 > maxWidth || !similarSize(line, anchor)) return 0;
    return (
      (Math.abs(line.x0 - anchor.x0) <= ALIGN_TOLERANCE ? 1 : 0) |
      (Math.abs(line.x1 - anchor.x1) <= ALIGN_TOLERANCE ? 2 : 0)
    );
  };
  // the nearest flush line starting right under the label, in its block or the next one
  let first: LayoutLine | null = null;
  for (const line of page.lines) {
    if (line === anchor || !startsUnder(line, anchor) || !flush(line)) continue;
    if (!first || line.y0 < first.y0) first = line;
  }
  if (!first) return wideLineBelow(page, anchor);
  // a line as wide as the label is flush both ways; the column's edge is what the rest share
  let side = flush(first);
  const out = [first];
  let prev = first;
  for (const line of page.lines.slice(page.lines.indexOf(first) + 1)) {
    const gap = line.y0 - prev.y1;
    if (out.length >= MAX_LINES || line.block !== first.block) break;
    if ((flush(line) & side) === 0 || gap < -1 || gap > h) break;
    side &= flush(line);
    out.push(line);
    prev = line;
  }
  return out;
}

/** Whether `line` starts right under `anchor`: within one label height. */
function startsUnder(line: LayoutLine, anchor: LayoutLine): boolean {
  const gap = line.y0 - anchor.y1;
  return gap >= -1 && gap <= height(anchor);
}

// A full-width caption under its label passes only as a whole block of its own that ends a sentence: a paragraph
// that opens under a label is longer and runs on.
const WIDE_BLOCK_LINES_MAX = 2;
const SENTENCE_END = /[.!?]["'”»)]?$/u;

function wideLineBelow(page: LayoutPage, anchor: LayoutLine): LayoutLine[] | null {
  const first = page.lines.find(
    (line) =>
      line !== anchor &&
      startsUnder(line, anchor) &&
      Math.abs(line.x0 - anchor.x0) <= ALIGN_TOLERANCE &&
      similarSize(line, anchor),
  );
  if (!first) return null;
  const block = page.lines.filter((l) => l.block === first.block);
  if (block[0] !== first || block.length > WIDE_BLOCK_LINES_MAX) return null;
  if (block.some((l) => Math.abs(l.x0 - first.x0) > ALIGN_TOLERANCE || !similarSize(l, first))) return null;
  return SENTENCE_END.test(block.at(-1)?.text.trim() ?? "") ? block : null;
}

/**
 * The lines after `first` in its block that read as its wrap: same type size, tightly spaced, in order, and either
 * left-aligned with `first`, set inside its width (a centred caption), or flush with `hangLeft`, the label's edge,
 * under which a hanging caption wraps.
 */
function continuation(page: LayoutPage, first: LayoutLine, hangLeft: number): LayoutLine[] {
  const out: LayoutLine[] = [];
  let prev = first;
  for (const line of page.lines.slice(page.lines.indexOf(first) + 1)) {
    if (out.length >= MAX_LINES - 1 || line.block !== first.block) break;
    const gap = line.y0 - prev.y1;
    const aligned = Math.abs(line.x0 - first.x0) <= ALIGN_TOLERANCE || Math.abs(line.x0 - hangLeft) <= ALIGN_TOLERANCE;
    const inside = line.x0 >= first.x0 - ALIGN_TOLERANCE && line.x1 <= first.x1 + ALIGN_TOLERANCE;
    if (!(aligned || inside) || !similarSize(line, first) || gap < -1 || gap > height(prev)) break;
    out.push(line);
    prev = line;
  }
  return out;
}

// Text on the label's own baseline is placed as its caption, so its shape is judged loosely: one word, identifiers
// and mixed-case starts all count. Still out: a bare number (rows of an index), admonitions, a second label.
const BESIDE_START = /^[\p{L}\d(]/u;
const BARE_NUMBER = /^[\d\s.,–-]+$/u;

function besideShape(text: string): boolean {
  return BESIDE_START.test(text) && !BARE_NUMBER.test(text) && !ADMONITION.test(text) && /\p{L}{2}/u.test(text);
}

// A column under the label is placed too, but labels of a diagram also stack under things: it must open capitalised
// and run to two words.
const COLUMN_START = /^[\p{Lu}\d(]/u;

function columnShape(text: string): boolean {
  const words = text.split(/[\s-]+/u).filter((w) => /\p{L}/u.test(w)).length;
  return besideShape(text) && COLUMN_START.test(text) && words >= 2 && !PAGE_LIST_TAIL.test(text);
}

/** Join the lines into caption text and apply the shape test; null when it fails. */
function finish(lines: LayoutLine[], shape: (text: string) => boolean): string | null {
  let text = (lines[0]?.text ?? "").replace(PUA_LEAD, "").trim();
  for (const line of lines.slice(1)) {
    if (text.length >= CAPTION_MAX) break;
    text = joinLine(text, line.text.trim());
  }
  // the joined text is judged: a side column's first line can be one word
  if (!shape(text) || FIGURE_WORD.test(text)) return null;
  return markCut(text);
}

function height(line: LayoutLine): number {
  return line.y1 - line.y0;
}

function similarSize(a: LayoutLine, b: LayoutLine): boolean {
  const ratio = height(a) / height(b);
  return ratio >= HEIGHT_RATIO_MIN && ratio <= HEIGHT_RATIO_MAX;
}

/** A label as a word of the page carries it, in the form labels are compared in (`1.5.` is `1.5`). */
function printedLabel(s: string): string {
  return canonicalLabel(s.replace(/[.:,]+$/u, ""));
}

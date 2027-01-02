// Where an EPUB section ends (#987): at the next entry of the table of contents, or before it at a heading of
// the section's level or higher that the contents leave out, as the reader sees the next one begin there.
import type { ConverterLabel } from "../../book-text/converter-label.js";
import { lineStartAt } from "../epub-toc.js";
import { normalizeTitle } from "./front-matter-titles.js";
import { type Heading, scanHeadings } from "./headings.js";
import type { SectionRange } from "./sections.js";

// a part of a title needs this much substance, so that a stray "1" is not taken for the entry's heading
const MIN_PART_CHARS = 6;

/** Whether a heading says the entry's title, or enough of its first or last words. */
function saysTitle(heading: Heading, title: string): boolean {
  const words = normalizeTitle(heading.title);
  const want = normalizeTitle(title);
  if (words === want) return true;
  return words.length >= MIN_PART_CHARS && (want.startsWith(`${words} `) || want.endsWith(` ${words}`));
}

/** The index of the first heading at or after `offset`. */
function firstFrom(headings: readonly Heading[], offset: number): number {
  let from = 0;
  let to = headings.length;
  while (from < to) {
    const middle = Math.floor((from + to) / 2);
    if ((headings[middle]?.start ?? offset) < offset) from = middle + 1;
    else to = middle;
  }
  return from;
}

/** The stretch of the text that belongs to one entry alone: up to where a later entry starts. */
interface Stretch {
  title: string;
  from: number;
  to: number;
}

/**
 * The entry's own headings: those its section opens with, nothing but blank lines between them, and those
 * that say its title further down, where the document opens with something else.
 */
function ownHeadings(text: string, headings: readonly Heading[], { title, from, to }: Stretch): Heading[] {
  const own: Heading[] = [];
  let openedTo = from;
  for (let i = firstFrom(headings, from); i < headings.length; i++) {
    const heading = headings[i];
    if (!heading || heading.start >= to) break;
    const opens = text.slice(openedTo, heading.start).trim() === "";
    if (opens) openedTo = text.indexOf("\n", heading.start) + 1 || text.length;
    if (opens || saysTitle(heading, title)) own.push(heading);
  }
  return own;
}

/** For each section, where the next one that starts further down starts. */
function laterStarts(sections: readonly SectionRange[], textLength: number): number[] {
  const out = sections.map(() => textLength);
  for (let i = sections.length - 2; i >= 0; i--) {
    const next = sections[i + 1];
    const here = sections[i];
    if (!next || !here) continue; // unreachable: i + 1 < sections.length
    out[i] = next.charStart > here.charStart ? next.charStart : (out[i + 1] ?? textLength);
  }
  return out;
}

/** For each section, where the last entry under it starts, or itself when it has none. */
function lastStartsUnder(sections: readonly SectionRange[]): number[] {
  const out = sections.map((s) => s.charStart);
  for (let i = sections.length - 1; i >= 0; i--) {
    const parent = sections[i]?.parent ?? null;
    if (parent !== null) out[parent] = Math.max(out[parent] ?? 0, out[i] ?? 0);
  }
  return out;
}

/** What ends a section early: a heading of its depth or a shallower one that is no entry's, in `(after, end)`. */
interface Cut {
  after: number;
  end: number;
  depth: number;
  isEntry: (heading: Heading) => boolean;
}

/** Where the first such heading starts, else `end`. */
function cutEnd(headings: readonly Heading[], { after, end, depth, isEntry }: Cut): number {
  const found = headings
    .slice(firstFrom(headings, after + 1), firstFrom(headings, end))
    .find((heading) => heading.depth <= depth && !isEntry(heading));
  return found?.start ?? end;
}

/**
 * The sections of an EPUB table of contents, each ended before the first heading of its level or higher that
 * is no entry's own. A section's level in the text is the shallowest of its own headings; one without any
 * keeps its end. A section never ends before an entry under it, nor runs past the one above it.
 */
export function endAtUnlistedHeadings(
  text: string,
  sections: readonly SectionRange[],
  converter: ConverterLabel | undefined,
): SectionRange[] {
  const headings = scanHeadings(text, converter);
  const later = laterStarts(sections, text.length);
  const own = sections.map((s, i) =>
    ownHeadings(text, headings, { title: s.title, from: s.charStart, to: later[i] ?? text.length }),
  );
  const listed = new Set(own.flat());
  // a heading an entry points into is that entry's, also where the entry starts in the middle of its line
  const entryLines = new Set(sections.map((s) => lineStartAt(text, s.charStart)));
  const isEntry = (heading: Heading): boolean => listed.has(heading) || entryLines.has(heading.start);
  const under = lastStartsUnder(sections);
  const out: SectionRange[] = [];
  for (const [i, section] of sections.entries()) {
    const first = own[i]?.[0];
    const above = section.parent === null ? undefined : out[section.parent];
    const end = Math.min(section.charEnd, above?.charEnd ?? section.charEnd);
    if (!first) {
      out.push({ ...section, charEnd: end });
      continue;
    }
    const depth = Math.min(...(own[i] ?? []).map((h) => h.depth));
    const after = Math.max(first.start, under[i] ?? first.start);
    out.push({ ...section, charEnd: cutEnd(headings, { after, end, depth, isEntry }) });
  }
  return out;
}

// Where an EPUB section ends (#987): at the next entry of the table of contents, or before it at a heading of
// the section's level or higher that the contents leave out, as the reader sees the next one begin there.
import type { ConverterLabel } from "../../book-text/converter-label.js";
import { lineStartAt } from "../epub-toc.js";
import { normalizeTitle } from "./front-matter-titles.js";
import { type Heading, scanHeadings } from "./headings.js";
import type { SectionRange } from "./sections.js";

// the number a title or a heading may lead with, which the other one may leave out. A roman one alone needs its
// dot, colon or bracket: "Vi basics" has no number
const NUMBER_LABEL =
  /^\s*(?:(?:chapter|part|section|appendix|глава|часть|раздел|розділ|частина|додаток)\s+(?:\d+(?:\.\d+)*|[ivxl]+)[.:)]?|\d+(?:\.\d+)*[.:)]?|[ivxl]+[.:)])\s+(?=\S)/iu;

/** A title's words without its number. */
const unnumbered = (title: string): string => normalizeTitle(title.replace(NUMBER_LABEL, ""));

/** Whether a heading says the entry's title, whatever number either of them leads with. */
const saysTitle = (heading: Heading, title: string): boolean => unnumbered(heading.title) === unnumbered(title);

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

/**
 * The stretch of the text that belongs to one entry alone, from its start up to where a later entry starts,
 * and where the entry before it starts.
 */
interface Stretch {
  title: string;
  before: number;
  from: number;
  to: number;
}

/** The headings of `[from, to)`. */
const within = (headings: readonly Heading[], from: number, to: number): Heading[] =>
  headings.slice(firstFrom(headings, from), firstFrom(headings, to));

/** Those the stretch opens with, nothing but blank lines between them. */
function openingHeadings(text: string, stretch: readonly Heading[], from: number): Heading[] {
  let openedTo = from;
  let count = 0;
  for (const heading of stretch) {
    if (text.slice(openedTo, heading.start).trim() !== "") break;
    openedTo = text.indexOf("\n", heading.start) + 1 || text.length;
    count++;
  }
  return stretch.slice(0, count);
}

/** The headings that are one entry's own, and the number of `#` its level has in the text. */
interface Own {
  headings: Heading[];
  depth: number;
}

const shallowest = (headings: readonly Heading[]): number =>
  headings.reduce((depth, heading) => Math.min(depth, heading.depth), Number.POSITIVE_INFINITY);

/**
 * The entry's own headings: those its section opens with and, when none of them says its title, those further
 * down that do, since a document may open with something else. Its depth is that of the opening one that says
 * its title. Else it is the shallowest of its own ones, and of one before its start that says its title, where
 * the entry's document was found late.
 */
function ownHeadings(text: string, headings: readonly Heading[], { title, before, from, to }: Stretch): Own | null {
  const stretch = within(headings, from, to);
  const says = (heading: Heading): boolean => saysTitle(heading, title);
  const opening = openingHeadings(text, stretch, from);
  const named = opening.filter(says);
  if (named.length > 0) return { headings: opening, depth: shallowest(named) };
  const below = stretch.slice(opening.length).filter(says);
  const own = [...opening, ...below];
  if (own.length === 0) return null;
  const early = below.length > 0 ? [] : within(headings, before, from).filter(says);
  return { headings: own, depth: shallowest([...own, ...early]) };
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

/** For each section, where the one before it that starts higher up starts, or 0. */
function earlierStarts(sections: readonly SectionRange[]): number[] {
  const out = sections.map(() => 0);
  for (const [i, here] of sections.entries()) {
    const previous = sections[i - 1];
    if (previous) out[i] = previous.charStart < here.charStart ? previous.charStart : (out[i - 1] ?? 0);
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
 * is no entry's own. A section without a heading of its own has no level in the text and keeps its end. A
 * section never ends before an entry under it, nor runs past the one above it.
 */
export function endAtUnlistedHeadings(
  text: string,
  sections: readonly SectionRange[],
  converter: ConverterLabel | undefined,
): SectionRange[] {
  const headings = scanHeadings(text, converter);
  const later = laterStarts(sections, text.length);
  const earlier = earlierStarts(sections);
  const own = sections.map((s, i) =>
    ownHeadings(text, headings, {
      title: s.title,
      before: earlier[i] ?? 0,
      from: s.charStart,
      to: later[i] ?? text.length,
    }),
  );
  const listed = new Set(own.flatMap((entry) => entry?.headings ?? []));
  // a heading an entry points into is that entry's, also where the entry starts in the middle of its line
  const entryLines = new Set(sections.map((s) => lineStartAt(text, s.charStart)));
  const isEntry = (heading: Heading): boolean => listed.has(heading) || entryLines.has(heading.start);
  const under = lastStartsUnder(sections);
  const out: SectionRange[] = [];
  for (const [i, section] of sections.entries()) {
    const entry = own[i];
    const above = section.parent === null ? undefined : out[section.parent];
    const end = Math.min(section.charEnd, above?.charEnd ?? section.charEnd);
    const first = entry?.headings[0];
    if (!entry || !first) {
      out.push({ ...section, charEnd: end });
      continue;
    }
    const { depth } = entry;
    const after = Math.max(first.start, under[i] ?? first.start);
    out.push({ ...section, charEnd: cutEnd(headings, { after, end, depth, isEntry }) });
  }
  return out;
}

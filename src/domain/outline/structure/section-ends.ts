// Where an EPUB section ends (#987): at the next entry of the table of contents, or before it at a heading of
// the section's level or higher that the contents leave out, as the reader sees the next one begin there.
import type { ConverterLabel } from "../../book-text/converter-label.js";
import { lineStartAt } from "../epub-toc.js";
import { normalizeTitle } from "./front-matter-titles.js";
import { type Heading, scanHeadings } from "./headings.js";
import type { SectionRange } from "./sections.js";

const LABEL_WORDS = "chapter|part|section|appendix|глава|часть|раздел|розділ|частина|додаток";

// the number a title or a heading may lead with, which the other one may leave out. A roman one alone needs its
// dot, colon or bracket: "Vi basics" has no number
const NUMBER_LABEL = new RegExp(
  String.raw`^\s*(?:(?:${LABEL_WORDS})\s+(?:\d+(?:\.\d+)*|[ivxl]+)[.:)]?|\d+(?:\.\d+)*[.:)]?|[ivxl]+[.:)])\s+(?=\S)`,
  "iu",
);

/** A title's words without its number. */
const unnumbered = (title: string): string => normalizeTitle(title.replace(NUMBER_LABEL, ""));

/** Whether a heading says the entry's title, whatever number either of them leads with. */
const saysTitle = (heading: Heading, title: string): boolean => unnumbered(heading.title) === unnumbered(title);

// the tens a number above twenty starts with when spelled out, as normalised: an apostrophe is a space there,
// save the letter one (U+02BC)
const TENS =
  "twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|" +
  "двадцать|тридцать|сорок|пятьдесят|шестьдесят|семьдесят|восемьдесят|девяносто|" +
  "двадцять|тридцять|п[ ʼ]?ятдесят|шістдесят|сімдесят|вісімдесят|дев[ ʼ]?яносто";

// a heading that only counts says which chapter it is, not where its title stands or how deep it is. After
// a word such as "chapter" or "appendix" any one word counts, as it may be spelled out ("One") or a letter,
// and so does a second one after the tens ("Twenty-One")
const NUMBER_ONLY = new RegExp(
  String.raw`^(?:(?:${LABEL_WORDS}) (?:(?:${TENS}) )?\S+(?: \d+)*|\d+(?: \d+)*|[ivxl]+)$`,
  "u",
);

const onlyNumbers = (headings: readonly Heading[]): boolean =>
  headings.every((heading) => NUMBER_ONLY.test(normalizeTitle(heading.title)));

/** The index of the first of `items`, sorted by where they start, that starts at or after `offset`. */
function firstFrom(items: readonly { start: number }[], offset: number): number {
  let from = 0;
  let to = items.length;
  while (from < to) {
    const middle = Math.floor((from + to) / 2);
    if ((items[middle]?.start ?? offset) < offset) from = middle + 1;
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

/** The headings that are one entry's own, and the number of `#` its level has in the text, 0 when none shows it. */
interface Own {
  headings: Heading[];
  depth: number;
  /** The section cannot end before this: its start, or the heading below its opening that says its title. */
  shownAt: number;
}

const shallowest = (headings: readonly Heading[]): number =>
  headings.reduce((depth, heading) => Math.min(depth, heading.depth), Number.POSITIVE_INFINITY);

/**
 * The entry's own headings: those its section opens with and, when none of them says its title, those further
 * down that do, since a document may open with something else. Its depth is that of the opening one that says
 * its title. Else it is the shallowest of its own ones, and of one before its start that says its title, where
 * the entry's document was found late, or 0 when all it has is a number it opens with. Null when it has no
 * heading of its own.
 */
function ownHeadings(text: string, headings: readonly Heading[], { title, before, from, to }: Stretch): Own | null {
  const stretch = within(headings, from, to);
  const says = (heading: Heading): boolean => saysTitle(heading, title);
  const opening = openingHeadings(text, stretch, from);
  const named = opening.filter(says);
  if (named.length > 0) return { headings: opening, depth: shallowest(named), shownAt: from };
  const below = stretch.slice(opening.length).filter(says);
  const own = [...opening, ...below];
  if (own.length === 0) return null;
  // the title stands further down, so nothing above it ends the section
  if (below[0]) return { headings: own, depth: shallowest(own), shownAt: below[0].start };
  // depth 0 is a level no heading has: the section keeps its end, and the ones above do not end before it
  if (onlyNumbers(opening)) return { headings: opening, depth: 0, shownAt: from };
  const early = within(headings, before, from).filter(says);
  return { headings: own, depth: shallowest([...own, ...early]), shownAt: from };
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

/** What the entries under one section ask of it: the text it may not end before. */
interface Under {
  /** Where the last of them starts. */
  start: number;
  /** Where the longest of those with a heading of their own ends. */
  end: number;
}

/**
 * For each section, where it ends by its own headings: read from the last one, so that a section's end is
 * known before the one above it asks for it.
 */
function ownEnds(
  headings: readonly Heading[],
  sections: readonly SectionRange[],
  { own, isEntry }: { own: readonly (Own | null)[]; isEntry: (heading: Heading) => boolean },
): number[] {
  const under: Under[] = sections.map((s) => ({ start: s.charStart, end: s.charStart }));
  const ends = sections.map((s) => s.charEnd);
  for (const [i, section] of [...sections.entries()].toReversed()) {
    const entry = own[i];
    const held = under[i];
    if (!held) continue; // unreachable: under has one per section
    if (entry) {
      const after = Math.max(entry.shownAt, held.start, held.end - 1);
      ends[i] = cutEnd(headings, { after, end: section.charEnd, depth: entry.depth, isEntry });
    }
    const above = section.parent === null ? undefined : under[section.parent];
    if (above) {
      above.start = Math.max(above.start, held.start);
      above.end = Math.max(above.end, entry ? (ends[i] ?? 0) : held.end);
    }
  }
  return ends;
}

/**
 * The sections of an EPUB table of contents, each ended before the first heading of its level or higher that
 * is no entry's own. A section with no heading of its own, or whose headings only count it, keeps its end. A
 * section does not end before the heading that says its title, nor before an entry under it has ended; one without a heading of its own ends with the one
 * above it at the latest.
 */
export function endAtUnlistedHeadings(
  text: string,
  sections: readonly SectionRange[],
  converter: ConverterLabel | undefined,
): SectionRange[] {
  const headings = scanHeadings(text, converter);
  const starts = sections.map((s) => ({ start: s.charStart }));
  const own = sections.map((s) =>
    ownHeadings(text, headings, {
      title: s.title,
      // where the entries that start above it and below it do; two may share one start
      before: starts[firstFrom(starts, s.charStart) - 1]?.start ?? 0,
      from: s.charStart,
      to: starts[firstFrom(starts, s.charStart + 1)]?.start ?? text.length,
    }),
  );
  const listed = new Set(own.flatMap((entry) => entry?.headings ?? []));
  // a heading an entry points into is that entry's, also where the entry starts in the middle of its line
  const entryLines = new Set(sections.map((s) => lineStartAt(text, s.charStart)));
  const isEntry = (heading: Heading): boolean => listed.has(heading) || entryLines.has(heading.start);
  const ends = ownEnds(headings, sections, { own, isEntry });
  const out: SectionRange[] = [];
  for (const [i, section] of sections.entries()) {
    const above = section.parent === null ? undefined : out[section.parent];
    const end = ends[i] ?? section.charEnd;
    out.push({ ...section, charEnd: Math.min(end, above?.charEnd ?? end) });
  }
  return out;
}

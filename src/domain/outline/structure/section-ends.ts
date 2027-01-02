// Where an EPUB section ends (#987): at the next entry of the table of contents, or before it at a heading of
// the section's level or higher that the contents leave out, as the reader sees the next one begin there.
import type { ConverterLabel } from "../../book-text/converter-label.js";
import { lineStartAt } from "../epub-toc.js";
import { normalizeTitle } from "./front-matter-titles.js";
import { type Heading, scanHeadings } from "./headings.js";
import type { SectionRange } from "./sections.js";

const LABEL_WORDS = "chapter|part|section|appendix|глава|часть|раздел|розділ|частина|додаток";

// the tens a number above twenty starts with when spelled out
const TENS =
  "twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|" +
  "двадцать|тридцать|сорок|пятьдесят|шестьдесят|семьдесят|восемьдесят|девяносто|" +
  "двадцять|тридцять|п[ ʼ]?ятдесят|шістдесят|сімдесят|вісімдесят|дев[ ʼ]?яносто";

// the number a title or a heading may lead with, which the other one may leave out. A roman one alone, and one
// spelled out or a letter after a word such as "chapter", need their dot, colon or bracket: "Vi basics" and
// "Chapter summary" have no number
const NUMBER_LABEL = new RegExp(
  String.raw`^\s*(?:(?:${LABEL_WORDS})\s+(?:(?:\d+(?:\.\d+)*|[ivxl]+)[.:)]?|(?:(?:${TENS})[\s-]+)?\p{L}+[.:)])|\d+(?:\.\d+)*[.:)]?|[ivxl]+[.:)])\s+(?=\S)`,
  "iu",
);

// "п'ятий" and "дев'ятий" are one word (#1078): normalising makes a space of ' and ’, but keeps the letter
// apostrophe. Only these two are rewritten, so "Додаток П. Яблука" stays a letter and a title
const joined = (title: string): string => title.replaceAll(/(?<=п|дев)['’](?=я)/giu, "ʼ");

/** A title's words without its number. */
const unnumbered = (title: string): string => normalizeTitle(joined(title).replace(NUMBER_LABEL, ""));

/** Whether a heading says the entry's title, whatever number either of them leads with. */
const saysTitle = (heading: Heading, title: string): boolean => unnumbered(heading.title) === unnumbered(title);

// a heading that only counts says which chapter it is, not where its title stands or how deep it is. After
// a word such as "chapter" or "appendix" any one word counts, as it may be spelled out ("One") or a letter,
// and so does a second one after the tens ("Twenty-One")
const NUMBER_ONLY = new RegExp(
  String.raw`^(?:(?:${LABEL_WORDS}) (?:(?:${TENS}) )?\S+(?: \d+)*|\d+(?: \d+)*|[ivxl]+)$`,
  "u",
);

const onlyCounts = (heading: Heading): boolean => NUMBER_ONLY.test(normalizeTitle(joined(heading.title)));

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
  /** The titles, without their numbers, of every entry that starts at `from`. */
  atStart: ReadonlySet<string>;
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
  /** The section cannot end before this: its start, or the heading below its opening that says its title. */
  shownAt: number;
}

const shallowest = (headings: readonly Heading[]): number =>
  headings.reduce((depth, heading) => Math.min(depth, heading.depth), Number.POSITIVE_INFINITY);

/**
 * The entry's own headings: those its section opens with and, when none of them says its title, those further
 * down that do, since a document may open with something else. Its depth is that of the opening one that says
 * its title, or of a shallower number the section opens with, as both name the chapter; a number that is another
 * entry's title at the same start is that entry's. Else it is the shallowest of its own ones, and of one before its start that says its title, where
 * the entry's document was found late. Null when the text shows no level: it has no heading of its own, or
 * only a bare number it opens with.
 */
function ownHeadings(text: string, headings: readonly Heading[], bounds: Stretch): Own | null {
  const { title, before, from, to, atStart } = bounds;
  const stretch = within(headings, from, to);
  const says = (heading: Heading): boolean => saysTitle(heading, title);
  const opening = openingHeadings(text, stretch, from);
  const named = opening.filter(says);
  if (named.length > 0) {
    const numbers = opening.filter((heading) => onlyCounts(heading) && !atStart.has(unnumbered(heading.title)));
    return { headings: opening, depth: shallowest([...named, ...numbers]), shownAt: from };
  }
  const below = stretch.slice(opening.length).filter(says);
  const own = [...opening, ...below];
  // the title stands further down, so nothing above it ends the section
  if (below[0]) return { headings: own, depth: shallowest(own), shownAt: below[0].start };
  // also true when it opens with no heading at all
  if (opening.every(onlyCounts)) return null;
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

/**
 * For each section, where it ends: read from the last one, so that a section's end is known before the one
 * above it asks for it. No section ends before one under it has, so the spans stay nested.
 */
function sectionEnds(
  headings: readonly Heading[],
  sections: readonly SectionRange[],
  { own, isEntry }: { own: readonly (Own | null)[]; isEntry: (heading: Heading) => boolean },
): number[] {
  // how far each section already reaches: its own start, then the ends of the entries under it
  const reach = sections.map((s) => s.charStart);
  const ends = sections.map((s) => s.charEnd);
  for (const [i, section] of [...sections.entries()].toReversed()) {
    const entry = own[i];
    if (entry) {
      const after = Math.max(entry.shownAt, (reach[i] ?? 0) - 1);
      ends[i] = cutEnd(headings, { after, end: section.charEnd, depth: entry.depth, isEntry });
    }
    if (section.parent !== null) reach[section.parent] = Math.max(reach[section.parent] ?? 0, ends[i] ?? 0);
  }
  return ends;
}

/**
 * The sections of an EPUB table of contents, each ended before the first heading of its level or higher that
 * is no entry's own. A section with no heading of its own, or whose headings only count it, keeps its end. A
 * section does not end before the heading that says its title, nor before an entry under it has ended.
 */
export function endAtUnlistedHeadings(
  text: string,
  sections: readonly SectionRange[],
  converter: ConverterLabel | undefined,
): SectionRange[] {
  const headings = scanHeadings(text, converter);
  const starts = sections.map((s) => ({ start: s.charStart }));
  const titlesAt = new Map<number, Set<string>>();
  for (const s of sections) {
    titlesAt.set(s.charStart, (titlesAt.get(s.charStart) ?? new Set()).add(unnumbered(s.title)));
  }
  const own = sections.map((s) =>
    ownHeadings(text, headings, {
      title: s.title,
      // where the entries that start above it and below it do; two may share one start
      before: starts[firstFrom(starts, s.charStart) - 1]?.start ?? 0,
      from: s.charStart,
      to: starts[firstFrom(starts, s.charStart + 1)]?.start ?? text.length,
      atStart: titlesAt.get(s.charStart) ?? new Set(),
    }),
  );
  const listed = new Set(own.flatMap((entry) => entry?.headings ?? []));
  // a heading an entry points into is that entry's, also where the entry starts in the middle of its line
  const entryLines = new Set(sections.map((s) => lineStartAt(text, s.charStart)));
  const isEntry = (heading: Heading): boolean => listed.has(heading) || entryLines.has(heading.start);
  const ends = sectionEnds(headings, sections, { own, isEntry });
  return sections.map((section, i) => ({ ...section, charEnd: ends[i] ?? section.charEnd }));
}

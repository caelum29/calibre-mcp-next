// The Figures of one Book, as calibre_list_figures reports them, a page at a time. Captions and section titles are
// Book text, so they go inside the Untrusted fence (one nonce per result). Pure. The tool maps it to its
// structuredContent.
import { noTextReason } from "../book-text/extract-format.js";
import { UNTRUSTED_FENCE_LEGEND, untrustedFence, type UntrustedFence } from "../book-text/untrusted-fence.js";
import { describeOtherToolCursor, type InvalidCursor } from "../kernel/cursor.js";
import type { Limit } from "../kernel/limit.js";
import { cut, oneLine } from "../kernel/one-line.js";
import { placeAt, sectionLabelLine, type BookPlaces, type Place } from "../outline/place.js";
import type { Figure } from "./book-figures.js";
import type { FigureRange } from "./figure-cursor.js";
import { figureHandle, type FigureSource } from "./figure-handle.js";

/** One Figure of the list, with its Place: a Figure with no place in the Book text has its page alone. */
export interface ListedFigure extends Place {
  /** Names this Figure in another call, without the Book or the Format. */
  handle: string;
  label: string;
  /** Cut with `…` when it is long; empty when the Book prints a label alone. */
  caption: string;
  /** Where it stands in the Book text; null when it has no place there. */
  offset: number | null;
}

export interface FigureList extends FigureSource {
  range: FigureRange;
  /** How many Figures the list has, on all its pages. */
  total: number;
  /** In a narrowed list, how many Figures of the Format it leaves out as they have no place; else null. */
  withoutPlace: number | null;
  /** How many images of the whole Format have no Caption; they are never listed. */
  uncaptioned: number;
  /** Number of the first Figure on this page, from 1; 0 when there is none. */
  first: number;
  figures: ListedFigure[];
  /** Continues after the last Figure on this page; null on the last page. */
  nextCursor: string | null;
}

/** Figures on a page; {@link PAGE_CHARS} may end it earlier. */
export const LIST_FIGURES_LIMIT = { max: 100, default: 30, min: 1 } as const satisfies Limit;

// Longest Caption, and longest line of section titles, that a list shows.
const LINE_CHARS = 200;

// What the Figures of one page may add up to in both channels together: with the lines around them a result stays
// under 24,000 characters, as the largest window of calibre_read_book does (ADR-0010).
const PAGE_CHARS = 22_500;

// The names and punctuation of one Figure's fields in structuredContent, and the second fence there.
const FIELD_CHARS = 170;

// Any nonce of the length the NonceSource gives: only the length of a fenced block is read from it.
const SIZING_FENCE = untrustedFence("0".repeat(8));

/** Why calibre_list_figures refused a Cursor: also another list's, or one of a text that changed. */
export type InvalidFigureCursor = InvalidCursor<"other_list" | "text_changed">;

/** No Figures to list: the Format asked for never has any, or the Book lacks the one that has. */
export type NoFigureFormat =
  | { code: "format_not_found"; reason: "format_without_figures"; format: string }
  | { code: "format_not_found"; reason: "book_without_pdf"; bookId: number; formats: string[] };

/** The Figures of a range, and in a narrowed one how many it leaves out as they have no place. */
export function figuresInRange(
  figures: readonly Figure[],
  { start, end }: FigureRange,
): { inRange: readonly Figure[]; withoutPlace: number | null } {
  if (start === undefined && end === undefined) return { inRange: figures, withoutPlace: null };
  const from = start ?? 0;
  const to = end ?? Number.POSITIVE_INFINITY;
  return {
    inRange: figures.filter(({ offset }) => offset !== undefined && offset >= from && offset < to),
    withoutPlace: figures.filter(({ offset }) => offset === undefined).length,
  };
}

/** A Figure as the list shows it; `places` is undefined when its offset cannot be looked up. */
export function listedFigure(source: FigureSource, figure: Figure, places: BookPlaces | undefined): ListedFigure {
  const { label, caption, offset, page } = figure;
  const place = places && offset !== undefined ? placeAt(places, offset) : undefined;
  return {
    handle: figureHandle(source, figure),
    label,
    caption: cut(oneLine(caption), LINE_CHARS),
    offset: offset ?? null,
    section: place?.section ?? null,
    // a text that ebook-convert made has no pages, and the Caption's own page is known all the same
    pageLabel: place?.pageLabel ?? page,
  };
}

/** The first Figures of `listed` that stay within the result budget, and at least one. */
export function pageOfFigures(listed: readonly ListedFigure[]): ListedFigure[] {
  const figures: ListedFigure[] = [];
  let chars = 0;
  for (const figure of listed) {
    // the text block once more for structuredContent, which has the same words
    chars += 2 * figureBlock(figure, SIZING_FENCE).length + FIELD_CHARS;
    if (figures.length > 0 && chars > PAGE_CHARS) break;
    figures.push(figure);
  }
  return figures;
}

/** A section's titles as both channels show them, on one line; its offsets name it whole. */
export const sectionTitles = (label: readonly string[]): string => cut(sectionLabelLine(label), LINE_CHARS);

const plural = (n: number): string => `${n} ${n === 1 ? "Figure" : "Figures"}`;

function rangeWords({ start, end }: FigureRange): string {
  if (start === undefined && end === undefined) return "";
  if (end === undefined) return `, from offset ${start}`;
  return `, from offset ${start ?? 0} up to ${end}`;
}

/** How many Figures a narrowed list leaves out as they have no place, and how to see them. */
function withoutPlaceLines(withoutPlace: number | null): string[] {
  if (withoutPlace === null) return [];
  const how = withoutPlace === 0 ? "" : " Leave start and end out to list them too.";
  return [`Figures with no place in the Book text, so in no range: ${withoutPlace}.${how}`];
}

/** What the list has, and what it leaves out. */
function summaryLines({ libraryId, bookId, format, range, total, withoutPlace, uncaptioned }: FigureList): string[] {
  return [
    `${plural(total)} in Book ${bookId} (${format}), Library ${libraryId}${rangeWords(range)}.`,
    ...withoutPlaceLines(withoutPlace),
    `Images without a Caption in the whole ${format.toUpperCase()}, never listed: ${uncaptioned}.`,
  ];
}

/** A Figure's lines: what is known of it, then its section's titles and its Caption inside one fence. */
function figureBlock({ handle, label, caption, offset, section, pageLabel }: ListedFigure, fence: UntrustedFence) {
  const facts = [
    `- Figure ${label}`,
    ...(pageLabel === null ? [] : [`PDF page ${pageLabel}`]),
    offset === null ? "no place in the Book text" : `offset ${offset}`,
    ...(section ? [`section ${section.start}–${section.end} (its titles are the first line)`] : []),
    ...(caption === "" ? ["printed without Caption text"] : []),
    `handle ${handle}`,
  ].join(", ");
  const bookText = [...(section ? [sectionTitles(section.label)] : []), ...(caption === "" ? [] : [caption])];
  return bookText.length === 0 ? facts : `${facts}:\n${fence.wrap(bookText.join("\n"))}`;
}

/** How to read the fence and a cut Caption, then where to read on. */
const LEGEND_AND_HINT = `${UNTRUSTED_FENCE_LEGEND} A Caption that ends in … is cut. Read around a Figure with calibre_read_book at its offset.`;

/** Which Figures this page shows, and the Cursor for the next one. */
function pageLines({ first, figures, total, nextCursor }: FigureList): string[] {
  const last = first + figures.length - 1;
  const which = last === first ? `Figure ${first}` : `Figures ${first}–${last}`;
  return [
    `Showing ${which} of ${total}.`,
    nextCursor === null ? "This is the last page." : `Next: cursor ${nextCursor}`,
  ];
}

/** The list as text: what it has and leaves out, how to read it, a block per Figure, where the page sits. */
export function formatFigureList(list: FigureList, fence: UntrustedFence): string {
  if (list.total === 0) return summaryLines(list).join("\n");
  const blocks = list.figures.map((figure) => figureBlock(figure, fence));
  return [...summaryLines(list), LEGEND_AND_HINT, ...blocks, ...pageLines(list)].join("\n");
}

/** What the model reads when `start` and `end` name no part of a Book text; undefined when they do. */
export function describeRefusedRange({ start, end }: FigureRange): string | undefined {
  const bounds = Object.entries({ start, end });
  const negative = bounds.find(([, value]) => value !== undefined && value < 0);
  if (negative) {
    return `${negative[0]} is ${negative[1]}, and an offset into the Book text is 0 or more. Pass a section's start and end from calibre_get_book_outline, or leave both out for the whole Book.`;
  }
  if (start === undefined || end === undefined || end > start) return undefined;
  return `end ${end} is not after start ${start}, so no Figure can be between them. Pass an end greater than ${start}, such as the section's end, or leave end out.`;
}

const LIST_AGAIN = "To go on, list again without a cursor.";

/** What the model reads when a Cursor was refused: why, and how to get a good one. */
export function describeInvalidFigureCursor(error: InvalidFigureCursor): string {
  switch (error.reason) {
    case "unreadable":
      return `This cursor was not issued by calibre_list_figures, or it was changed. Pass the cursor exactly as the last result gave it. ${LIST_AGAIN}`;
    case "other_list":
      return `This cursor continues another list: another Book, Format, Library, start or end. Pass it with the same book_id (and library_id, format, start and end, if any) it came from. ${LIST_AGAIN}`;
    case "text_changed":
      return `The Book's text changed since this cursor was issued (the PDF was replaced or converted again), so its Figures may be others. ${LIST_AGAIN}`;
    case "other_tool":
      return describeOtherToolCursor(error.tool, "calibre_list_figures");
  }
}

/** What the model reads when there is no Format with Figures to list. */
export function describeNoFigureFormat(error: NoFigureFormat): string {
  if (error.reason === "format_without_figures") {
    return `Figures can be listed from the PDF of a Book only, not from ${quotedFormat(error.format)}. Leave format out to list the Figures of its PDF.`;
  }
  const has = error.formats.length === 0 ? "no Format at all" : error.formats.join(", ");
  return `Figures can be listed from a PDF only, and Book ${error.bookId} has ${has}. Tell the user that its Figures cannot be listed.`;
}

// the argument as the call gave it, which may be anything
const quotedFormat = (format: string): string => cut(oneLine(format), 20).toUpperCase();

/** What the model reads for a PDF without text: no other Format has Figures, so none is offered. */
export const describeNoTextForFigures = (format: string): string =>
  `The ${format.toUpperCase()} has no text layer: ${noTextReason(format)}. Figures are found by their Captions in the text, so none can be listed.`;

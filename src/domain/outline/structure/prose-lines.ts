// The one scanner of heading lines (#1048): which lines of a Book text are prose, so that no comment in
// code is read as a heading and no scene break hides the headings after it.
import { isMadeByEbookConvert, type ConverterLabel } from "../../book-text/converter-label.js";

/** A line of a Book text and the offset it starts at. */
export interface TextLine {
  text: string;
  start: number;
}

/** A line that starts with three or more backticks or tildes. */
interface FenceLine {
  char: string;
  length: number;
  /** Nothing stands after the run: only such a line closes a fence. */
  bare: boolean;
}

// a tab is the indent of list text, so code in a list item has its four spaces after the tabs; a page
// break stands before the first line of a PDF page
const CODE_INDENT = /^[\f\t]* {4}/;
const FENCE = /^(`{3,}|~{3,})(.*)$/;

/** The lines of `text`, each with its offset (handles \n and \r\n). */
export function linesOf(text: string): TextLine[] {
  let start = 0;
  return text.split("\n").map((line) => {
    const at = start;
    start += line.length + 1;
    return { text: line, start: at };
  });
}

function fenceLine(line: string): FenceLine | null {
  const [, run, rest] = FENCE.exec(line) ?? [];
  return run === undefined ? null : { char: run.charAt(0), length: run.length, bare: rest === "" };
}

/**
 * For each line, whether it starts a fence that a later line closes. Read from the end, so that many
 * unclosed fences in a hostile text cost no scan each.
 */
function closedLater(fences: readonly (FenceLine | null)[]): boolean[] {
  const longest = new Map<string, number>();
  const closed = fences.map(() => false);
  for (const [i, fence] of [...fences.entries()].toReversed()) {
    if (!fence) continue;
    const closer = longest.get(fence.char) ?? 0;
    closed[i] = closer >= fence.length;
    if (fence.bare) longest.set(fence.char, Math.max(closer, fence.length));
  }
  return closed;
}

/** For each line, whether it stands in a fence, its first and last line included. */
function inFence(fences: readonly (FenceLine | null)[]): boolean[] {
  const closed = closedLater(fences);
  let open: FenceLine | null = null;
  return fences.map((fence, i) => {
    if (open) {
      if (fence?.bare && fence.char === open.char && fence.length >= open.length) open = null;
      return true;
    }
    if (fence && closed[i]) open = fence;
    return open !== null;
  });
}

/**
 * The lines trimmed, and empty where no heading can stand: in a block indented by four spaces, and in a
 * fence that is closed. ebook-convert writes no fence, so in its text a row of tildes is a scene break.
 */
export function proseLines(lines: readonly TextLine[], converter: ConverterLabel | undefined): TextLine[] {
  const prose = lines.map((line) => (CODE_INDENT.test(line.text) ? "" : line.text.trim()));
  const fences = prose.map(fenceLine);
  const fenced = isMadeByEbookConvert(converter) ? [] : inFence(fences);
  // a row of tildes is no title either, when an underline follows it
  return lines.map(({ start }, i) => ({ start, text: fenced[i] || fences[i] ? "" : (prose[i] ?? "") }));
}

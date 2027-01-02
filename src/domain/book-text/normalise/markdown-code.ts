// Finds the code in ebook-convert's Markdown: `<pre>` blocks (indented by four spaces), code spans
// (marked when they stand in a table) and backtick fences (Calibre 9.22 writes none). It reads the raw output, because the character
// rules turn the no-break spaces that open a paragraph into the plain ones of a `<pre>`.

import type { CodeRanges, CodeSpan, Range } from "./rules.js";

const CODE_INDENT = 4;
/**
 * Opens or closes a fence: its backticks, then the info string. Tildes make no fence: Calibre writes
 * none, and a paragraph of the book that starts with them comes out bare.
 */
const FENCE = /^[ \t]*(`{3,})([^\n]*)$/;
/** The `>` of a quote with its space, or a list marker with its padding. */
const CONTAINER = /(>) ?|(?:\+|\d+\.)(?: +|$)/y;
/** The line under a table's header row, as Calibre writes it. */
const DELIMITER_ROW = /^\|(?: -+ \|)+$/;

type LineKind = "blank" | "code" | "prose";

/** What the lines of the open paragraph have shown so far. */
interface Paragraph {
  runs: TickRun[];
  /** Where the line before starts, when it has the form of a row. */
  rowStart?: number | undefined;
  /** Where the header row of the paragraph's table starts; the table ends with the paragraph. */
  tableStart?: number | undefined;
}

interface Fence {
  start: number;
  length: number;
}

/** A run of backticks; `escaped` when a backslash makes its first one a character of the book. */
interface TickRun {
  at: number;
  length: number;
  escaped: boolean;
}

/** Skips the containers that open at `at`, up to and including one `>`, and counts the list markers. */
function skipContainers(line: string, at: number): { at: number; markers: number; quoted: boolean } {
  let markers = 0;
  let next = at;
  CONTAINER.lastIndex = at;
  for (let m = CONTAINER.exec(line); m !== null; m = CONTAINER.exec(line)) {
    next = CONTAINER.lastIndex;
    if (m[1] !== undefined) return { at: next, markers, quoted: true };
    markers += 1;
  }
  return { at: next, markers, quoted: false };
}

/**
 * Tells the lines of a `<pre>` from prose, line after line, and says where a line's text begins. Calibre indents the text of a list item
 * by a tab, which sets it apart from the four spaces of code. In a quote it writes four spaces for
 * that tab, so there the open list items are counted. A `<pre>` right after a list in a quote looks the
 * same as a paragraph of the last item, and is read as prose.
 */
function lineReader(): (line: string) => { kind: LineKind; at: number } {
  /** Open list items at each quote depth; outside quotes none is counted. */
  const open: number[] = [0];

  return (line) => {
    let at = line.search(/[^\t]|$/);
    for (let depth = 0; ; depth += 1) {
      const indent = line.slice(at).search(/[^ ]|$/);
      at += indent;
      if (at === line.length) {
        open.length = Math.min(open.length, depth + 1);
        return { kind: "blank", at };
      }
      const items = open[depth] ?? 0;
      if (indent >= CODE_INDENT * (items + 1)) return { kind: "code", at };
      const inner = skipContainers(line, at);
      open[depth] = depth === 0 ? 0 : Math.min(items, Math.floor(indent / CODE_INDENT)) + inner.markers;
      if (!inner.quoted) {
        open.length = depth + 1;
        return { kind: "prose", at: inner.at };
      }
      at = inner.at;
    }
  };
}

/** True when an odd number of backslashes stands before `at`: the last one escapes what follows. */
function isEscaped(line: string, at: number): boolean {
  let from = at;
  while (line[from - 1] === "\\") from -= 1;
  return (at - from) % 2 === 1;
}

/** Adds the backtick runs of a line of prose that starts at `start` of the text to its paragraph's. */
function collectRuns(line: string, start: number, paragraph: TickRun[]): void {
  for (const { 0: ticks, index } of line.matchAll(/`+/g)) {
    paragraph.push({ at: start + index, length: ticks.length, escaped: isEscaped(line, index) });
  }
}

/**
 * Adds a line of prose whose text begins at `at`, after its quote and list markers. A table is told
 * by its delimiter row under a row: a paragraph that only starts with a pipe is none (#1047).
 */
function addLine(paragraph: Paragraph, line: string, { start, contentAt }: { start: number; contentAt: number }): void {
  collectRuns(line, start, paragraph.runs);
  const content = line.slice(contentAt);
  if (DELIMITER_ROW.test(content)) paragraph.tableStart ??= paragraph.rowStart;
  // a row ends in its pipe; a line of a paragraph with line breaks ends in two spaces
  paragraph.rowStart = content.startsWith("|") && content.endsWith("|") ? start : undefined;
}

/**
 * The code spans of one paragraph: a run opens a span that the next run of the same length closes
 * (CommonMark). Inside a span a backslash is a character, so an escaped run can still close one.
 */
function pairRuns(runs: readonly TickRun[]): CodeSpan[] {
  const opening = (run: TickRun) => (run.escaped ? run.length - 1 : run.length);
  // from the end, so each run finds its closer without a scan of its own
  const closers: (number | undefined)[] = [];
  const nextOfLength = new Map<number, number>();
  for (const [i, run] of [...runs.entries()].toReversed()) {
    closers[i] = nextOfLength.get(opening(run));
    nextOfLength.set(run.length, i);
  }
  const spans: CodeSpan[] = [];
  let free = 0; // the first run no span has taken
  for (const [i, run] of runs.entries()) {
    const closer = closers[i];
    const close = closer === undefined ? undefined : runs[closer];
    if (i < free || closer === undefined || close === undefined) continue;
    const ticks = opening(run);
    spans.push({ start: run.at + run.length - ticks, end: close.at + ticks, ticks });
    free = closer + 1;
  }
  return spans;
}

/**
 * The fence a line opens. A backtick fence has no backtick in its info string (CommonMark), else the
 * line holds a code span.
 */
function openedFence(line: string, start: number): Fence | undefined {
  const [, run, info = ""] = FENCE.exec(line) ?? [];
  if (run === undefined || info.includes("`")) return undefined;
  return { start, length: run.length };
}

/** A fence closes only on a run of backticks at least as long, with nothing after it. */
function closes(fence: Fence, line: string): boolean {
  const [, run = "", info = ""] = FENCE.exec(line) ?? [];
  return run.length >= fence.length && info.trim() === "";
}

/** The code of `raw`, ebook-convert's Markdown, in document order. */
export function findCode(raw: string): CodeRanges {
  const fences: Range[] = [];
  const spans: CodeSpan[] = [];
  const all: Range[] = [];
  const kindOf = lineReader();
  let fence: Fence | undefined;
  let paragraph: Paragraph = { runs: [] };

  const endParagraph = () => {
    const tableStart = paragraph.tableStart ?? raw.length;
    for (const found of pairRuns(paragraph.runs)) {
      const span: CodeSpan = found.start > tableStart ? { ...found, inTable: true } : found;
      spans.push(span);
      all.push(span);
    }
    paragraph = { runs: [] };
  };
  const endFence = (from: Fence, end: number) => {
    fences.push({ start: from.start, end });
    all.push({ start: from.start, end });
    fence = undefined;
  };

  let start = 0;
  for (const full of raw.split("\n")) {
    const line = full.endsWith("\r") ? full.slice(0, -1) : full; // Calibre ends lines with \r\n on Windows
    const end = start + line.length;
    if (fence !== undefined) {
      if (closes(fence, line)) endFence(fence, end);
    } else {
      const { kind, at: contentAt } = kindOf(line);
      fence = kind === "prose" ? openedFence(line, start) : undefined;
      if (kind === "prose" && fence === undefined) addLine(paragraph, line, { start, contentAt });
      else endParagraph();
      if (kind === "code") all.push({ start, end });
    }
    start += full.length + 1;
  }
  endParagraph();
  if (fence !== undefined) endFence(fence, raw.length); // an unclosed fence runs to the end
  return { fences, spans, all };
}

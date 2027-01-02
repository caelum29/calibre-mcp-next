// Rule plumbing of the normalisation stage: the rule and rule-set shapes, the code ranges rules
// leave alone, and the helpers rule sets build on.

import { mergeTouching, toCleanedInOrder, type TextEdit } from "../offset-map.js";

/** `[start, end)` of a text. */
export interface Range {
  readonly start: number;
  readonly end: number;
}

/** A code span with its delimiters, each `ticks` backticks long. */
export interface CodeSpan extends Range {
  readonly ticks: number;
  /** In a row of a table, where Calibre escapes a pipe even in code. */
  readonly inTable?: boolean;
}

/** The code of a text, each list in document order with no overlaps; `all` holds the other lists too. */
export interface CodeRanges {
  readonly fences: readonly Range[];
  readonly spans: readonly CodeSpan[];
  readonly all: readonly Range[];
}

export const NO_CODE: CodeRanges = { fences: [], spans: [], all: [] };

/** One pass of a rule set: input text, with where its code is → output text plus its edits (input → output). */
export interface TextRule {
  readonly name: string;
  apply(text: string, code: CodeRanges): RuleResult;
}

export interface RuleResult {
  text: string;
  edits: TextEdit[];
}

/** A named, ordered list of rules (one concern, such as characters or EPUB artefacts). */
export interface RuleSet {
  readonly name: string;
  readonly rules: readonly TextRule[];
  /** Finds the code in the converter's raw output, for a set whose rules leave code alone. */
  readonly findCode?: (raw: string) => CodeRanges;
}

/** The code ranges after a pass: where its edits moved them. */
export function moveCode(code: CodeRanges, edits: readonly TextEdit[]): CodeRanges {
  const moved = <R extends Range>(ranges: readonly R[]): R[] => {
    const at = toCleanedInOrder(edits);
    return ranges.map((range) => ({ ...range, start: at(range.start), end: at(range.end) }));
  };
  return { fences: moved(code.fences), spans: moved(code.spans), all: moved(code.all) };
}

/** True when `[start, end)` touches one of `ranges` (in document order, no overlaps). */
export function overlaps(ranges: readonly Range[], start: number, end: number): boolean {
  // binary search for the first range that ends after `start`: a scan of them all per match is quadratic
  let lo = 0;
  let hi = ranges.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((ranges[mid]?.end ?? 0) > start) hi = mid;
    else lo = mid + 1;
  }
  const range = ranges[lo];
  return range !== undefined && range.start < end;
}

/**
 * Replace every match of `re` (global) by `replace(match)`; `undefined` or the match itself keeps
 * it. Returns the new text and the edits, for rules that are one regex.
 */
export function replaceMatches(
  text: string,
  re: RegExp,
  replace: (m: RegExpExecArray) => string | undefined,
): RuleResult {
  const edits: TextEdit[] = [];
  const out: string[] = [];
  let last = 0;
  let shift = 0;
  re.lastIndex = 0;
  for (let m = re.exec(text); m !== null; m = re.exec(text)) {
    if (m[0].length === 0) {
      re.lastIndex += 1; // never loop on an empty match
      continue;
    }
    const by = replace(m);
    if (by === undefined || by === m[0]) continue;
    out.push(text.slice(last, m.index), by);
    edits.push({
      inStart: m.index,
      inEnd: m.index + m[0].length,
      outStart: m.index + shift,
      outEnd: m.index + shift + by.length,
    });
    shift += by.length - m[0].length;
    last = m.index + m[0].length;
  }
  if (edits.length === 0) return { text, edits };
  out.push(text.slice(last));
  return { text: out.join(""), edits: mergeTouching(edits) };
}

/** A range and the text that takes its place. */
export interface Replacement extends Range {
  readonly by: string;
}

/**
 * Replace the given ranges of `text` (sorted, no overlaps). Each is its own edit, so positions
 * between two deleted markers map back exactly.
 */
export function replaceRanges(text: string, replacements: readonly Replacement[]): RuleResult {
  const edits: TextEdit[] = [];
  const parts: string[] = [];
  let last = 0;
  let shift = 0;
  for (const { start, end, by } of replacements) {
    parts.push(text.slice(last, start), by);
    edits.push({ inStart: start, inEnd: end, outStart: start + shift, outEnd: start + shift + by.length });
    shift += by.length - (end - start);
    last = end;
  }
  if (edits.length === 0) return { text, edits };
  parts.push(text.slice(last));
  return { text: parts.join(""), edits: mergeTouching(edits) };
}

// EPUB artefact rule set of the normalisation stage (calibre-mcp #560): Calibre's Markdown writer
// (ebook-convert --txt-output-formatting=markdown) leaves punctuation escapes, emphasis markers,
// inline-code backticks, blank-line runs, trailing spaces and token-spaced code in the text.
// Nothing inside a fenced code block changes, and heading markers stay (the Outline reads them).

import type { TextEdit } from "../offset-map.js";
import { deleteSpans, replaceMatches, type RuleResult, type RuleSet, type TextRule } from "./rules.js";

/**
 * `[start, end)` ranges of fenced code blocks (fence lines included). CommonMark matching: a fence
 * closes only on a line of the same character (``` or ~~~), at least as long, with nothing after it,
 * so a ``` line inside a ~~~ block or a ```` block is content, not a close.
 */
function fencedRanges(text: string): [number, number][] {
  const ranges: [number, number][] = [];
  const fence = /^[ \t]*(`{3,}|~{3,})([^\n]*)$/gm;
  let open: { at: number; char: string; len: number } | undefined;
  for (let m = fence.exec(text); m !== null; m = fence.exec(text)) {
    const [line, run = "", info = ""] = m;
    const char = run.charAt(0);
    if (open === undefined) {
      // a backtick fence's info string has no backtick (CommonMark), else it is inline code
      if (char === "`" && info.includes("`")) continue;
      open = { at: m.index, char, len: run.length };
    } else if (char === open.char && run.length >= open.len && info.trim() === "") {
      ranges.push([open.at, m.index + line.length]);
      open = undefined;
    }
  }
  if (open !== undefined) ranges.push([open.at, text.length]); // an unclosed fence runs to the end
  return ranges;
}

/** `[start, end)` ranges of single-backtick inline code spans on one line. */
function codeSpanRanges(text: string): [number, number][] {
  return [...text.matchAll(/`[^`\n]+`/g)].map((m) => [m.index, m.index + m[0].length]);
}

const inside = (ranges: readonly [number, number][], at: number, end: number) =>
  ranges.some(([s, e]) => at < e && end > s);

/** A rule's name, its regex and the ranges of a text its matches must not touch. */
interface MatchRule {
  name: string;
  re: RegExp;
  protect: (text: string) => [number, number][];
}

/** A regex rule that leaves every match touching a protected range unchanged. */
function protectedRule(
  { name, re, protect }: MatchRule,
  replace: (m: RegExpExecArray) => string | undefined,
): TextRule {
  return {
    name,
    apply: (text: string): RuleResult => {
      const ranges = protect(text);
      return replaceMatches(text, re, (m) => (inside(ranges, m.index, m.index + m[0].length) ? undefined : replace(m)));
    },
  };
}

const fences = (text: string) => fencedRanges(text);
const fencesAndCode = (text: string) => [...fencedRanges(text), ...codeSpanRanges(text)];

/**
 * A rule that deletes markers around a kept body: each match of `re` (group 1 = the body) loses
 * its first `open` and last `close` chars. Matches touching a protected range, or that `keep` names, stay.
 */
function markerRule(
  { name, re, protect }: MatchRule,
  marks: { open: number; close: number; keep?: (m: RegExpExecArray) => boolean },
): TextRule {
  return {
    name,
    apply: (text: string): RuleResult => {
      const ranges = protect(text);
      const spans: [number, number][] = [];
      re.lastIndex = 0;
      for (let m = re.exec(text); m !== null; m = re.exec(text)) {
        const end = m.index + m[0].length;
        if (inside(ranges, m.index, end) || marks.keep?.(m)) continue;
        spans.push([m.index, m.index + marks.open]);
        if (marks.close > 0) spans.push([end - marks.close, end]);
      }
      return deleteSpans(text, spans);
    },
  };
}

// 3. A backslash before ASCII punctuation is a CommonMark escape: delete the backslash. Literal in
// fenced and inline code. The scan runs left to right and consumes a backslash pair as one escape,
// so `\\\(` becomes `\(` and an escaped backslash stays one backslash. `\#` opening a line stays
// escaped, so it never becomes an ATX heading for the chunker or the chapter detectors. Runs after
// the emphasis rules (an escaped `\*` is a literal star, never a marker) and before the code-span
// rule (which would remove the backticks that keep inline code literal).
const unescape = markerRule(
  { name: "markdown-unescape", re: /\\[!-/:-@[-`{-~]/g, protect: fencesAndCode },
  {
    open: 1,
    close: 0,
    keep: (m) => m[0] === String.raw`\#` && /(^|\n)[ \t]*$/.test(m.input.slice(Math.max(0, m.index - 64), m.index)),
  },
);

// 1-2. Paired emphasis (`**x**`, `*x*`) with CommonMark flanking: the opener is followed and the
// closer preceded by a non-space, and neither touches a letter, digit or backslash outside the
// pair, so `a*b`, `2 * 3`, `a*b*c` and an escaped `\*` stay. Underscore emphasis is left alone
// (identifiers like __init__). A strong body never holds `**`, so an unclosed opener's scan stops
// at the next `**` (linear on a long line of openers, #560 review).
const strong = markerRule(
  {
    name: "markdown-strong",
    re: /(?<![\p{L}\p{N}*\\])\*\*(?=[^\s*])(?:[^\n*]|\*(?!\*))*?[^\s*\\]\*\*(?![\p{L}\p{N}*])/gu,
    protect: fencesAndCode,
  },
  { open: 2, close: 2 },
);
const em = markerRule(
  {
    name: "markdown-em",
    re: /(?<![\p{L}\p{N}*\\])\*(?=[^\s*])[^\n*]*?[^\s*\\]\*(?![\p{L}\p{N}*])/gu,
    protect: fencesAndCode,
  },
  { open: 1, close: 1 },
);

// 4. Inline-code backticks at word boundaries: the code stays, the backticks go.
const backticks = markerRule(
  { name: "markdown-code-span", re: /(?<![`\p{L}\p{N}])`[^`\n]+`(?![`\p{L}\p{N}])/gu, protect: fences },
  { open: 1, close: 1 },
);

// 5. Token-spaced code (book 715: `np    .    array    (    x`). A line qualifies when, after
// its indentation, at least three runs of 3+ spaces separate its tokens and at least one token is
// bare punctuation; a space-aligned table has no bare punctuation token, so it stays. Each run
// becomes one space, and none next to `.`, `(` or `[`.
const SPACED_LINE = /^([ \t]*)(\S[^\n]*)$/gm;
const BARE_PUNCT = /(?:^| {3,})[.,()[\]{}=:;]+(?= {3,}|$)/;

/** True for a token-spaced code line (indentation already cut off). */
function isTokenSpaced(body: string): boolean {
  return (body.match(/\S {3,}(?=\S)/g) ?? []).length >= 3 && BARE_PUNCT.test(body);
}

const squeeze: TextRule = {
  name: "token-spaced-code",
  apply: (text) => {
    const ranges = fences(text);
    const edits: TextEdit[] = [];
    const parts: string[] = [];
    let last = 0;
    let shift = 0;
    for (const m of text.matchAll(SPACED_LINE)) {
      const [line, indent = "", body = ""] = m;
      const start = m.index + indent.length;
      if (inside(ranges, m.index, m.index + line.length)) continue;
      if (!isTokenSpaced(body)) continue;
      // per-run edits keep the offset map as fine as the change
      for (const run of body.matchAll(/ {3,}/g)) {
        const before = body[run.index - 1] ?? "";
        const after = body[run.index + run[0].length] ?? "";
        if (after === "") continue; // trailing spaces are rule 4's
        const by = ".([".includes(before) || ".([".includes(after) ? "" : " ";
        const at = start + run.index;
        parts.push(text.slice(last, at), by);
        edits.push({ inStart: at, inEnd: at + run[0].length, outStart: at + shift, outEnd: at + shift + by.length });
        shift += by.length - run[0].length;
        last = at + run[0].length;
      }
    }
    if (edits.length === 0) return { text, edits };
    parts.push(text.slice(last));
    return { text: parts.join(""), edits };
  },
};

// 6. Trailing spaces and tabs on a line (Markdown hard breaks). An empty ATX heading ("# ") keeps
// its space: it stays a heading marker for the chunker and the chapter detectors. A match starts
// only at the first blank of a run, so a long interior run is tried once, not once per space.
const trailing = protectedRule(
  { name: "trailing-spaces", re: /(?<![ \t])(?<!(?:^|\n)#{1,6})[ \t]+(?=\n|$)/g, protect: fences },
  () => "",
);

// 7. Three or more line breaks (blank-line runs) become one blank line; `\n\n` stays (the chunker
// prefers it). Runs only over plain `\n`, so a `\f` page break is never merged away.
const blankRuns = protectedRule({ name: "blank-runs", re: /\n{3,}/g, protect: fences }, () => "\n\n");

/** calibre-mcp #560: ebook-convert Markdown artefacts, after the character rules. */
export const EPUB_ARTEFACT_RULES: RuleSet = {
  name: "epub-artefacts",
  rules: [strong, em, unescape, backticks, squeeze, trailing, blankRuns],
};

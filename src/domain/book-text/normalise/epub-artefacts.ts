// EPUB artefact rule set of the normalisation stage (calibre-mcp #560): removes what ebook-convert's Markdown
// writer adds to the text (escapes, entities, markers, blank runs). No character in code is decoded or
// unescaped but a pipe in a table, and heading markers stay (the Outline reads them).

import type { TextEdit } from "../offset-map.js";
import { findCode } from "./markdown-code.js";
import {
  overlaps,
  replaceMatches,
  replaceRanges,
  type Range,
  type Replacement,
  type RuleResult,
  type RuleSet,
  type TextRule,
} from "./rules.js";

/** A rule that puts `by` in place of each match of `re` outside the fences; a `<pre>` is cleaned too. */
function layoutRule(name: string, re: RegExp, by: string): TextRule {
  return {
    name,
    apply: (text, code) =>
      replaceMatches(text, re, (m) => (overlaps(code.fences, m.index, m.index + m[0].length) ? undefined : by)),
  };
}

/** A rule that turns each match of `re` outside code into the replacements `edit` names. */
function proseRule(name: string, re: RegExp, edit: (m: RegExpExecArray) => readonly Replacement[]): TextRule {
  return {
    name,
    apply: (text, code) =>
      replaceRanges(
        text,
        [...text.matchAll(re)].flatMap((m) => (overlaps(code.all, m.index, m.index + m[0].length) ? [] : edit(m))),
      ),
  };
}

const rangeOf = (m: RegExpExecArray): Range => ({ start: m.index, end: m.index + m[0].length });

/** Deletes the first and the last `length` characters of a range. */
const unwrap = ({ start, end }: Range, length: number): Replacement[] => [
  { start, end: start + length, by: "" },
  { start: end - length, end, by: "" },
];

// 1-2. Paired emphasis (`**x**`, `*x*`) with CommonMark flanking: the opener is followed and the
// closer preceded by a non-space, and neither touches a letter, digit or backslash outside the
// pair, so `a*b`, `2 * 3`, `a*b*c` and an escaped `\*` stay. Underscore emphasis is left alone
// (identifiers like __init__). A strong body never holds `**`, so an unclosed opener's scan stops
// at the next `**` (linear on a long line of openers, #560 review).
const strong = proseRule(
  "markdown-strong",
  /(?<![\p{L}\p{N}*\\])\*\*(?=[^\s*])(?:[^\n*]|\*(?!\*))*?[^\s*\\]\*\*(?![\p{L}\p{N}*])/gu,
  (m) => unwrap(rangeOf(m), 2),
);
const em = proseRule("markdown-em", /(?<![\p{L}\p{N}*\\])\*(?=[^\s*])[^\n*]*?[^\s*\\]\*(?![\p{L}\p{N}*])/gu, (m) =>
  unwrap(rangeOf(m), 1),
);

// 3. Calibre puts one backslash before every pipe of a table cell, in a code span too (#1047).
// Elsewhere a backslash in code is the book's own. Prose is left to the literals rule.
const tablePipes: TextRule = {
  name: "table-code-pipes",
  apply: (text, code) =>
    replaceRanges(
      text,
      code.spans.flatMap((span) =>
        span.inTable
          ? [...text.slice(span.start, span.end).matchAll(/\\\|/g)].map((m) => {
              const start = span.start + m.index;
              return { start, end: start + 1, by: "" };
            })
          : [],
      ),
    ),
};

// 4. Code-span delimiters at word boundaries: the code stays, the backticks go, with the space
// Calibre pads inside them when the code starts or ends with a backtick or has a space at both ends.
// Runs before the next rule, while the `<!-- -->` between two spans still stands for the boundary.
const codeSpans: TextRule = {
  name: "markdown-code-span",
  apply: (text, code) =>
    replaceRanges(
      text,
      code.spans.flatMap((span) => {
        const touchesWord =
          /[\p{L}\p{N}]$/u.test(text.slice(Math.max(0, span.start - 2), span.start)) ||
          /^[\p{L}\p{N}]/u.test(text.slice(span.end, span.end + 2));
        if (touchesWord) return [];
        const body = text.slice(span.start + span.ticks, span.end - span.ticks);
        const padded = body.startsWith(" ") && body.endsWith(" ") && body.trim() !== "";
        return unwrap(span, span.ticks + (padded ? 1 : 0));
      }),
    ),
};

const ENTITIES: ReadonlyMap<string, string> = new Map([
  ["&lt;", "<"],
  ["&amp;", "&"],
  ["&#61;", "="],
]);

/** True for a `\#` that opens a line: unescaped it would become an ATX heading for the Outline. */
const opensLineWithHash = (m: RegExpExecArray) =>
  m[0] === String.raw`\#` && /(^|\n)[ \t]*$/.test(m.input.slice(Math.max(0, m.index - 64), m.index));

// 5. What Calibre writes for a character Markdown would read as markup: a backslash before ASCII
// punctuation, and since 9.22 three entities; also the empty comment that keeps two blocks or code
// spans apart. One left-to-right pass, so what one escape leaves never reads as another: `\\\(` becomes
// `\(`, `&amp;lt;` becomes `&lt;`, and a book's own `<!-- -->`, written `<\!-- -->`, stays. Runs after
// the emphasis rules: an escaped `\*` is a literal star, never a marker.
const literals = proseRule("markdown-literals", /\\[!-/:-@[-`{-~]|&(?:lt|amp|#61);|<!-- -->/g, (m) => {
  const [found] = m;
  if (!found.startsWith("\\")) return [{ ...rangeOf(m), by: ENTITIES.get(found) ?? "" }];
  return opensLineWithHash(m) ? [] : [{ start: m.index, end: m.index + 1, by: "" }];
});

// 6. Token-spaced code (book 715: `np    .    array    (    x`). A line qualifies when, after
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
  apply: (text, code): RuleResult => {
    const edits: TextEdit[] = [];
    const parts: string[] = [];
    let last = 0;
    let shift = 0;
    for (const m of text.matchAll(SPACED_LINE)) {
      const [line, indent = "", body = ""] = m;
      const start = m.index + indent.length;
      if (overlaps(code.fences, m.index, m.index + line.length)) continue;
      if (!isTokenSpaced(body)) continue;
      // per-run edits keep the offset map as fine as the change
      for (const run of body.matchAll(/ {3,}/g)) {
        const before = body[run.index - 1] ?? "";
        const after = body[run.index + run[0].length] ?? "";
        if (after === "") continue; // trailing spaces are rule 7's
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

// 7. Trailing spaces and tabs on a line (Markdown hard breaks). An empty ATX heading ("# ") keeps
// its space: it stays a heading marker for the chunker and the chapter detectors. A match starts
// only at the first blank of a run, so a long interior run is tried once, not once per space.
const trailing = layoutRule("trailing-spaces", /(?<![ \t])(?<!(?:^|\n)#{1,6})[ \t]+(?=\n|$)/g, "");

// 8. Three or more line breaks (blank-line runs) become one blank line; `\n\n` stays (the chunker
// prefers it). Runs only over plain `\n`, so a `\f` page break is never merged away.
const blankRuns = layoutRule("blank-runs", /\n{3,}/g, "\n\n");

/** calibre-mcp #560: ebook-convert Markdown artefacts, after the character rules. */
export const EPUB_ARTEFACT_RULES: RuleSet = {
  name: "epub-artefacts",
  rules: [strong, em, tablePipes, codeSpans, literals, squeeze, trailing, blankRuns],
  findCode,
};

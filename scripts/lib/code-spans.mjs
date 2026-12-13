// A PR body quotes the forms of Artem's decision and approval in code spans, and a quoted form is item
// text, never his word (#603). The readers test their markers on the masked text and cut the original.

// no code span crosses a block: a blank line, or the line that opens a list item, at any depth
const BLOCK_START = /^(?=[ \t]*$|[ \t]*(?:[-*+]|\d+[.)])[ \t])/m;
// an escaped character, or a run of backticks up to the next run of exactly as many (CommonMark), or
// else a whole run that nothing closes, which is literal text
const CODE_SPAN = /\\[\s\S]|(`+)(?!`)([\s\S]+?)(?<!`)\1(?!`)|`+/g;

const maskSpan = (match, ticks, content) =>
  ticks === undefined ? match : `${ticks}${content.replaceAll(/[^\n]/g, "x")}${ticks}`;

/** `text` with each code span's content turned into filler: same length, same line breaks, backticks kept. */
export function maskCodeSpans(text) {
  return text
    .split(BLOCK_START)
    .map((block) => block.replaceAll(CODE_SPAN, maskSpan))
    .join("");
}

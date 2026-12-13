// The Deviation backtest's body reader (#587): the items of a PR body's `## Deviations` and
// `## Frozen-test exception` sections, Artem's decision on each, and whether it accepted what the PR did.
import { maskCode, removeComments } from "../pr-body-check.mjs";

const HEADINGS = {
  deviation: /^##[ \t]+deviations[ \t]*$/im,
  frozen: /^##[ \t]+frozen-test exception\b.*$/im,
};
const PREFIX = { deviation: "D", frozen: "F" };
// a section ends at the next `## ` heading or at a thematic break, which a footer follows
const SECTION_END = /^(?:## | {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$)/m;
// a top-level list item; indented lines and unindented prose below it belong to it
const ITEM = /^(?:[-*+]|\d+[.)])[ \t]+/;
const NONE = /^(?:[-*+][ \t]+)?none\.?$/i;
// Artem's word on an item; a few early bodies wrote it with no colon after the date
const MARKER = /(?:Decided|Approved) by Artem \d{4}-\d{2}-\d{2}:?/;
// the marker opens its line: only indentation, a list marker and emphasis before it
const OPENS_LINE = /^[ \t]*(?:[-*+][ \t]+)?[*_]*$/;
// the marker follows a finished sentence, so the rest of the line is Artem's words, not the item's
const AFTER_SENTENCE = /[.!?)"”][ \t]*$/;

/** The lines under the section's heading up to the next one, comments removed; empty without the section. */
export function sectionLines(body, section) {
  const text = body.replaceAll("\r\n", "\n");
  const found = HEADINGS[section].exec(text);
  if (found === null) return [];
  const rest = text.slice(found.index + found[0].length);
  const end = SECTION_END.exec(rest);
  return removeComments(rest.slice(0, end === null ? undefined : end.index)).split("\n");
}

/**
 * The section's top-level list items, each as its lines paired with their masked forms; prose before the
 * first one is left out. A list line quoted in a fenced block starts no item.
 */
function listItems(lines) {
  const masked = maskCode(lines.join("\n")).split("\n");
  const items = [];
  for (const [i, line] of lines.entries()) {
    if (ITEM.test(masked[i])) items.push([[line, masked[i]]]);
    else items.at(-1)?.push([line, masked[i]]);
  }
  return items.filter((item) => !NONE.test(textOf(item).trim()));
}

const textOf = (item) =>
  item
    .map(([line]) => line)
    .join("\n")
    .trimEnd();

// Artem's kind of change opens their approval: the classifier is scored against it, so never reads it (#600)
const KIND = /^([*_ \t]*)kind [1-4](?![\w-])[.,:;]?[ \t]*/;

/** `line` without Artem's marker and kind, or undefined when the marker was all the line held. */
function withoutMarker(line, marker) {
  const before = line.slice(0, marker.index);
  if (OPENS_LINE.test(before)) return undefined;
  if (AFTER_SENTENCE.test(before)) return before.trimEnd();
  // a marker inside a sentence (`file.test.ts`: Approved by Artem …: <reason>) keeps the reason
  const after = line.slice(marker.index + marker[0].length).trimStart();
  // only an approval carries a kind: a `Decided by Artem` line keeps its words
  return `${before}${marker[0].startsWith("Approved") ? after.replace(KIND, "$1") : after}`;
}

/** The item's text without Artem's markers, and the words after the last one. */
function splitDecision(item) {
  const lines = [];
  let decision;
  for (const [line, unquoted] of item) {
    const marker = MARKER.exec(unquoted);
    if (marker === null) {
      lines.push(line);
      continue;
    }
    decision = line.slice(marker.index + marker[0].length).replace(/^[*_\s]+/, "");
    const kept = withoutMarker(line, marker);
    if (kept !== undefined) lines.push(kept);
  }
  const text = lines.join("\n").trimEnd();
  return decision === undefined ? { text } : { text, decision };
}

/** The items of one section of `body`, numbered in body order. */
function sectionItems(body, section) {
  return listItems(sectionLines(body, section)).map((item, i) => ({
    id: `${PREFIX[section]}${i + 1}`,
    section,
    ...splitDecision(item),
  }));
}

/** The items of `body`'s `## Deviations` and `## Frozen-test exception` sections, Deviations first. */
export function parseDecisions(body) {
  return [...sectionItems(body, "deviation"), ...sectionItems(body, "frozen")];
}

// decision 5 of #587 names these as overrides whatever option letter comes with them
const OVERRIDE_WORDS = /\b(?:combine|file an? (?:\w+ )?issue)\b/i;
// `(a)`, `1a`, `2 b`, or a bare letter before punctuation, maybe after a `yes`
const LEADING_OPTION = /^(?:yes[\s,:]+)?(?:\((\d*\s?[a-z])\)|(\d+\s?[a-z])\b|([a-z])(?=$|[,.;:!]))/i;
const NAMED_OPTION = /\boption \(?([a-z])\)?(?![a-z])/i;
const ACCEPT_WORDS = /^(?:ok|ок|okay|accepted|yes|as the PR does)\b/i;
// a pointer to a decision already taken elsewhere: "row 10 of #443", "R2-Q4 of #452"
const POINTER = /\b(?:row \d+|R\d+-Q\d+) of #\d+\b/i;

/** The option letter the decision picks, if it names one. */
function optionOf(text) {
  const leading = LEADING_OPTION.exec(text);
  const option = leading === null ? NAMED_OPTION.exec(text)?.[1] : (leading[1] ?? leading[2] ?? leading[3]);
  return option?.slice(-1).toLowerCase();
}

/** Whether Artem's decision `text` accepts what the PR does, overrides it, or cannot be read. */
export function classifyDecision(text) {
  const words = text.trim().replace(/^[*_"'“«\s]+/, "");
  if (OVERRIDE_WORDS.test(words)) return "override";
  const option = optionOf(words);
  if (option !== undefined) return option === "a" ? "accept" : "override";
  return ACCEPT_WORDS.test(words) || POINTER.test(words) ? "accept" : "unreadable";
}

const deviationsOf = (items) => items.filter(({ section }) => section === "deviation");

/**
 * The items of a PR whose body went through `versions` (oldest first, the final body last): each
 * Deviation's text from the last version with no decision yet, when its Deviations line up with the
 * final body's, else the final body stripped; decisions and Frozen-test items from the final body.
 */
export function extractItems(versions) {
  const final = parseDecisions(versions.at(-1) ?? "");
  const count = deviationsOf(final).length;
  if (count === 0) return { source: "none", items: final };
  const before = versions
    .map((version) => deviationsOf(parseDecisions(version)))
    .findLast((items) => items.length === count && items.every(({ decision }) => decision === undefined));
  if (before === undefined) return { source: "stripped", items: final };
  const items = final.map((item, i) => (item.section === "deviation" ? { ...item, text: before[i].text } : item));
  return { source: "before-decisions", items };
}

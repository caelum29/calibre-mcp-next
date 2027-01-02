// GitHub closes an issue on any closing keyword in a PR body (`close #N`), negated or not: PR #208's
// "It does not close #31 yet" closed #31 at merge (#213). This finds such keywords before the merge,
// and a closing body that hides what it left undone: PR #220 closed #32 with a criterion unmet (#228),
// and PR #231 decided a Deviation and deferred work with no issue (#247). PR #373's Frozen-test exception
// approval had no colon after the date, and only CI's frozen check said so (#408).
import { basename } from "node:path";
import { isDelegatedApproval } from "./delegation.mjs";

const REFERENCE = String.raw`((?:[\w.-]+\/[\w.-]+)?#\d+)`;
// GitHub's closing keywords, then an optional colon, then an issue reference
const CLOSING = new RegExp(String.raw`\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\b(?::\s*|\s+)${REFERENCE}`, "gi");
const PART_OF = new RegExp(String.raw`\bpart\s+of:?\s+${REFERENCE}`, "gi");
const NEGATION = /^(?:not|cannot|never|.*n['’]t)$/;
// a negation further back than this belongs to another clause: "doesn't fix #12, but closes #13"
const WINDOW = 3;
// nor does one before a sentence end or an earlier reference: "Not yet!\nCloses #5", "not close #5 closes #6"
const CLAUSE_END = /^.*(?:[.!?](?=\s)|\n|#\d+)/s;

const partialPrAdvice = (ref) =>
  `${ref}: for a partial PR write \`Refs ${ref}\`; GitHub closes ${ref} on any \`close ${ref}\`, negated or not.`;

const references = (body, pattern) => new Set([...body.matchAll(pattern)].map((match) => match[1].toLowerCase()));

/** Whether one of the WINDOW words right before `index` is a negation. */
function negatedAt(body, index) {
  const words = body.slice(0, index).replace(CLAUSE_END, "").split(/\s+/).filter(Boolean).slice(-WINDOW);
  return words.some((word) => NEGATION.test(word.toLowerCase().replaceAll(/[^\p{L}'’]/gu, "")));
}

// The sections a closing body lists what it left undone and its Deviations in: `none`, or one bullet
// per item. Only a body written with `## ` sections needs them, as the template and the pr skill
// both are; a one-line body is not held to a section it was never offered.
const SECTION = /^## /m;
const LEFT_UNDONE = /^##[ \t]+left undone[ \t]*$/im;
export const DEVIATIONS = /^##[ \t]+deviations[ \t]*$/im;
// a section ends at the next heading or at a CommonMark thematic break, which a footer follows
const SECTION_END = /^(?:## | {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$)/m;
const COMMENT = /<!--[\s\S]*?-->/g;
// a fenced block may quote a heading, as a diff of the PR template does; its closer may be longer than its
// opener, or it pairs with a later fence and takes what lies between (#604). An indented closer is not read:
// a column-0 line wrongly taken as an opener would pair with any indented fence below and take the headings. Column 0 and closed fences only: an
// indented or unclosed one must not take the headings below it away from the readers
const FENCE = /^(([`~])\2{2,})(?!(?<=`)[^\n]*`)[\s\S]*?^\1\2*[ \t]*$/gm;
export const NONE = /^(?:[-*+][ \t]+)?none$/i;
// `none.` and a reason, or `none` and a paragraph below it: `none` the reader meant, written with more
export const NONE_FIRST = /^(?:[-*+][ \t]+)?none\b(.*)$/i;
const MISSING = "missing";
const NONE_WITH_MORE = "none with more";
// a top-level list item: unindented `-`, `*`, `+` or `1.`; indented lines belong to the item above
const ITEM = /^(?:[-*+]|\d+[.)])[ \t]+(.*)$/;
// a list item at any depth, for the "deferred" rule, which a nested bullet must not escape (#247)
const ANY_ITEM = /^[ \t]*(?:[-*+]|\d+[.)])[ \t]+(.*)$/;
const HEADING = /^#{1,6}[ \t]/;
const DEFERRED = /\bdeferred\b/i;
const ISSUE = new RegExp(REFERENCE);

// A body quotes the forms of Artem's decision and approval in code spans and fenced blocks, and a quoted
// form is item text, never his word (#603, #604): the readers test their markers on the masked text and cut
// the original.
const FENCE_LINE = "(?:`{3,}[^`\\n]*|~{3,}.*)$";
// the line breaks no code span crosses: the one that ends a fence or heading line, and one before a blank
// line, a list item, a quote, a table row, a heading, a comment or a fence
const BLOCK_END = [
  String.raw`(?<=^[ \t]*(?:#{1,6}[ \t].*|${FENCE_LINE}))\n`,
  String.raw`\n(?=[ \t]*(?:$|(?:[-*+]|\d+[.)]|#{1,6})[ \t]|>|<!--|\|.*\|[ \t]*$|${FENCE_LINE}))`,
].join("|");
// A fenced block as CommonMark reads it, but at any indentation and after list markers: an item's content
// indent is not tracked. A closer is the opener's character, at least as long, alone on its line; without one
// the block runs to the end of the text. An indented block lies in a list item, so it closes before the next
// top-level item or not at all: else it pairs with that item's fence and shows its content.
const TOP_ITEM = String.raw`(?:[-*+]|\d+[.)])[ \t]`;
const LIST_MARKERS = String.raw`(?:(?:[-*+]|\d+[.)])[ \t]+)*`;
// `id` keeps the group names of the two fence alternatives apart
const fenceStart = (id) =>
  `[ \\t]*${LIST_MARKERS}(?<fence${id}>(?<mark${id}>[\`~])\\k<mark${id}>{2,})(?!\\k<mark${id}>)(?!(?<=\`)[^\\n]*\`).*`;
const fenceEnd = (id) => `[ \\t]*\\k<fence${id}>\\k<mark${id}>*[ \\t]*$`;
const CUT_FENCE = `(?<cut>^(?![\`~])${fenceStart("C")}(?:\\n(?!${fenceEnd("C")}|${TOP_ITEM})[^\\n]*)*\\n(?=${TOP_ITEM})[\\s\\S]*)`;
const FENCED_BLOCK = [
  `(?<opener>^${fenceStart("")})`,
  `(?<block>(?:\\n(?!${fenceEnd("")})[^\\n]*)*)`,
  String.raw`(?<closer>\n.*)?`,
].join("");
// read left to right, whichever opens first wins: an escaped character; an HTML comment, over any number
// of blocks; a fenced block; a run of backticks up to the next run of exactly as many in its block
// (CommonMark); or a run that nothing closes, which is literal text
const ESCAPE_OR_COMMENT = [String.raw`\\[\s\S]`, String.raw`<!--[\s\S]*?-->`];
const SPAN_OR_TICKS = [`(?<run>\`+)(?!\`)(?<span>(?:(?!${BLOCK_END})[\\s\\S])+?)(?<!\`)\\k<run>(?!\`)`, "`+"];
const INLINE = new RegExp([...ESCAPE_OR_COMMENT, CUT_FENCE, FENCED_BLOCK, ...SPAN_OR_TICKS].join("|"), "gm");
// the same without the fences, for the text of a block that never closes
const WITHIN_BLOCK = new RegExp([...ESCAPE_OR_COMMENT, ...SPAN_OR_TICKS].join("|"), "gm");
// whitespace is kept, so a blank line stays blank
const filler = (text) => text.replaceAll(/\S/g, "x");
// a fence never closed keeps its list markers, so the items below it are still items, undecided
const unclosedFiller = (text) => text.replaceAll(/(^(?:[-*+]|\d+[.)])(?=[ \t]))|\S/gm, (_, marker) => marker ?? "x");

/** `text` with what code spans and fenced blocks quote turned into filler: same length, same line breaks. */
export const maskCode = (text) =>
  text.replaceAll(INLINE, (match, ...args) => {
    const { cut, opener, block, closer, run, span } = args.at(-1);
    if (cut !== undefined) {
      const opened = cut.indexOf("\n");
      return cut.slice(0, opened) + unclosedFiller(cut.slice(opened));
    }
    if (opener !== undefined) {
      const masked = closer === undefined ? unclosedFiller(block) : filler(block);
      return `${opener}${masked}${closer ?? ""}`;
    }
    return run === undefined ? match : `${run}${filler(span)}${run}`;
  });

/**
 * `text` without its HTML comments; one quoted in a code span or a closed fenced block is text, so it stays.
 * A fence never closed keeps none: a commented-out line below it would count.
 */
export const removeComments = (text) =>
  text.replaceAll(INLINE, (match, ...args) => {
    if (match.startsWith("<!--")) return "";
    const { cut, opener, closer } = args.at(-1);
    const unclosed = cut !== undefined || (opener !== undefined && closer === undefined);
    return unclosed ? match.replaceAll(WITHIN_BLOCK, (part) => (part.startsWith("<!--") ? "" : part)) : match;
  });

// GitHub hides all below a comment that opens a line and is never closed
const UNCLOSED_COMMENT = /^ {0,3}<!--[\s\S]*/m;

/** The text of `body` that GitHub shows and reads: no comment, closed or not, and its code as filler. */
export const shownText = (body) =>
  maskCode(removeComments(body.replaceAll("\r\n", "\n"))).replace(UNCLOSED_COMMENT, "");

/** `body` as its sections are read: LF line ends (GitHub's web form types CRLF), fenced blocks removed. */
export const proseOf = (body) => body.replaceAll("\r\n", "\n").replaceAll(FENCE, "");

/** Matches `<verb> by Artem <YYYY-MM-DD>: <word>`: a bare "Decided by Artem" records nothing. */
export const signedByArtem = (verb) => new RegExp(String.raw`\b${verb} by Artem \d{4}-\d{2}-\d{2}:[ \t*]*[^\s*]`);

// the section under `heading` up to the next `## ` heading or thematic break, comments removed; its blank
// lines are kept, since a code span ends at one
function sectionText(text, heading) {
  const found = heading.exec(text);
  if (found === null) return "";
  const rest = text.slice(found.index + found[0].length);
  const end = SECTION_END.exec(rest);
  return removeComments(rest.slice(0, end === null ? undefined : end.index));
}

const nonBlank = (section) => section.split("\n").filter((line) => line.trim() !== "");

/** The non-blank lines under `heading` up to the next `## ` heading or thematic break, comments removed. */
export const sectionLines = (text, heading) => nonBlank(sectionText(text, heading));

/**
 * The section's top-level list items, each as its first line's text and the whole item with its indented
 * lines; `unquoted` is the same lines of `masked`.
 */
export function listItems(lines, masked = lines) {
  const items = [];
  for (const [i, line] of lines.entries()) {
    const item = ITEM.exec(line);
    if (item) items.push({ bullet: item[1].trim(), text: line, unquoted: masked[i] });
    else if (items.length > 0) {
      items.at(-1).text += `\n${line}`;
      items.at(-1).unquoted += `\n${masked[i]}`;
    }
  }
  return items;
}

/** The section's listItems, each with `unquoted`: its text with code masked, for the marker tests. */
export function sectionListItems(text, heading) {
  const section = sectionText(text, heading);
  return listItems(nonBlank(section), nonBlank(maskCode(section)));
}

/** Whether the section opens with `none` and says more: on its line, or below it in prose, not in bullets. */
function noneWithMore(lines) {
  const first = NONE_FIRST.exec(lines[0]?.trim() ?? "");
  if (first === null) return false;
  // a lone `none` line with a bullet right below it is read as bullets, as before #266
  return first[1] !== "" || !ITEM.test(lines[1] ?? "");
}

/**
 * The section's items: none for a lone `none`, MISSING for a section that is missing or holds no item,
 * NONE_WITH_MORE for `none` followed by prose.
 */
function sectionItems(text, heading) {
  const lines = sectionLines(text, heading);
  if (lines.length === 1 && NONE.test(lines[0].trim())) return [];
  if (noneWithMore(lines)) return NONE_WITH_MORE;
  const items = listItems(lines);
  return items.length === 0 ? MISSING : items;
}

/** What a closing body lacks under `## Left undone`: the section, a lone `none`, or an issue on each bullet. */
function leftUndoneProblems(text, refs) {
  const items = sectionItems(text, LEFT_UNDONE);
  if (items === MISSING) return [missingSectionAdvice(refs)];
  if (items === NONE_WITH_MORE) return [noneWithMoreAdvice("Left undone", LEFT_UNDONE_BULLETS)];
  return items.filter(({ text: item }) => !ISSUE.test(item)).map(({ bullet }) => bulletAdvice(bullet, refs));
}

// PR #254 wrote `none.` and then its reasons, and "missing or empty" sent the reader to the wrong fix (#266)
const noneWithMoreAdvice = (section, bullets) =>
  `\`## ${section}\` says \`none\` and then more text: \`none\` stands alone on its line. Move the explanation to \`## Decisions\`, or write ${bullets}.`;
const LEFT_UNDONE_BULLETS = "one bullet per item not done, each naming its follow-up issue (#N)";
const DEVIATIONS_BULLETS = "bullets";

const missingSectionAdvice = (refs) =>
  `\`## Left undone\` is missing or empty: this body closes ${refs}, so add the section with \`none\`, or one bullet per acceptance criterion or reviewer finding not done, each naming its follow-up issue (#N). A partial PR writes \`Refs ${refs}\` instead.`;

const bulletAdvice = (bullet, refs) =>
  `\`## Left undone\` bullet names no follow-up issue: "${bullet}". File the follow-up issue and link it (#N), or write \`Refs ${refs}\` instead of closing ${refs}.`;

// a Deviation is decided by Artem, so a closing body lists them even when there is none (#247)
const missingDeviationsAdvice = (refs) =>
  `\`## Deviations\` is missing or empty: this body closes ${refs}, so add the section with \`none\`, or one bullet per Deviation as AGENTS.md, "Decisions", defines it. What is not a Deviation goes under \`## Decisions\`, not here. Artem decides each Deviation before merge.`;

/** The sections a closing body written with `## ` headings lacks. */
function sectionProblems(text, closed) {
  if (closed.length === 0 || !SECTION.test(text)) return [];
  const refs = closed.join(", ");
  return [...leftUndoneProblems(text, refs), ...deviationsProblems(text, refs)];
}

/** What a closing body lacks under `## Deviations`: the section, or a lone `none`. */
function deviationsProblems(text, refs) {
  const items = sectionItems(text, DEVIATIONS);
  if (items === MISSING) return [missingDeviationsAdvice(refs)];
  return items === NONE_WITH_MORE ? [noneWithMoreAdvice("Deviations", DEVIATIONS_BULLETS)] : [];
}

/** Every list item at any depth, with the lines that continue it up to a blank line, heading or next item. */
function allListItems(text) {
  const items = [];
  let open = false;
  for (const line of text.replaceAll(COMMENT, "").split("\n")) {
    const item = ANY_ITEM.exec(line);
    const continues = open && line.trim() !== "" && !HEADING.test(line);
    if (item) items.push({ bullet: item[1].trim(), text: line });
    else if (continues) items.at(-1).text += `\n${line}`;
    open = item !== null || continues;
  }
  return items;
}

// "Deferred to the tickets that adapt those modules" in PR #231 left work no issue picks up (#247)
const deferredAdvice = (bullet) =>
  `"deferred" item names no issue: "${bullet}". File the follow-up issue and link it (#N).`;

/** The list items of a closing body that say "deferred" and name no issue. */
function deferredProblems(text, closed) {
  if (closed.length === 0) return [];
  return allListItems(text)
    .filter(({ text: item }) => DEFERRED.test(item) && !ISSUE.test(item))
    .map(({ bullet }) => deferredAdvice(bullet));
}

/** The PR body section that explains a changed RED line (ADR-0014). */
export const FROZEN_EXCEPTION = /^##[ \t]+Frozen-test exception\b.*$/im;
/** The files whose lines a RED commit freezes. */
export const TEST_FILE = /\.(?:test|contract)\.[cm]?[jt]sx?$/;
// `kind <N>` opens an approval: Artem's own kind of change, which scores the classifier's (#587, #600).
// A number that goes on (`12`, `2-3`, `2,3`, `2.5`) is not one of the four.
const APPROVAL = /\bApproved by Artem \d{4}-\d{2}-\d{2}:[ \t*]*kind [1-4](?![\w-]|[./,+–—]\d)/;
// A change outside every expect call waits for Artem until merge (#724): `Pending Artem: <why>` stands where
// the approval will. An item that holds one is not approved, whatever else it holds: a later change to a
// file Artem approved waits in the same item.
// Refusing reads any spelling of the mark; opening the PR takes the written form only
const PENDING_MARK = /\bpending[ \t]+artem[ \t*]*:/i;
const PENDING_WITH_WHY = /\bPending Artem:[ \t*]*[^\s*]/;
/** The form of a Frozen-test approval, as the refusals quote it. */
export const APPROVAL_FORM = "`Approved by Artem <YYYY-MM-DD>: kind <N> …`";
/** The four kinds of change to a RED line (#587 decision 7), as the refusals name them. */
export const KIND_ADVICE =
  "N is the kind of change, and Artem types it in his approval: 1 moved word for word, 2 a bug in the test itself, 3 adapted to the code or to another feature, 4 the meaning of the acceptance criterion changed.";
// a word of the section that may be a path: markdown and punctuation around it are not part of it
const WORD = /[^\s`'"()[\]{},;:*<>|]+/g;

/** Whether `text` names `path`; a bare file name is enough while no other of `files` shares it. */
export function named(text, path, files) {
  const name = basename(path);
  const unique = files.filter((other) => basename(other) === name).length === 1;
  return text.includes(path) || (unique && text.includes(name));
}

/** Whether Artem's own approval stands in `text`, whatever else it holds. */
export const approvedByArtem = (text) => APPROVAL.test(text);

const isApproval = (text, delegated) =>
  (APPROVAL.test(text) || (delegated && isDelegatedApproval(text))) && !PENDING_MARK.test(text);

/** The `items` that name `path`. */
export const itemsNaming = (items, path, files) => items.filter(({ text }) => named(text, path, files));

/** Whether at least one item names `path`, and each that does passes `test`. */
function everyNaming(items, { path, files }, test) {
  const naming = itemsNaming(items, path, files);
  return naming.length > 0 && naming.every(({ unquoted }) => test(unquoted));
}

/**
 * Whether every list item that names `path` holds an approval, and at least one does: PR #340's
 * exception sat in a paragraph outside the decisions he answered (#345). `items` come from
 * sectionListItems: an approval is read outside code spans and fenced blocks only. One by delegation counts
 * when `delegated` says so (ADR-0068).
 */
export const approved = (items, { path, files }, delegated) =>
  everyNaming(items, { path, files }, (text) => isApproval(text, delegated));

/** The test files `text` names, each once, in the order it names them. */
const testFilesIn = (text) =>
  [...new Set((text.match(WORD) ?? []).map((word) => word.replace(/\.+$/, "")))].filter((word) => TEST_FILE.test(word));

const NO_TEST_FILE_ADVICE = `\`## Frozen-test exception\` names no test file: write one list item per changed test file, with its path, why it changed and ${APPROVAL_FORM}, or drop the section when no RED test line changed.`;

const noApprovalAdvice = (files) =>
  `\`## Frozen-test exception\` has no approval with a kind for ${files.join(", ")}: write ${APPROVAL_FORM}, with a colon right after the date, into the list item that names each file, once Artem has approved it. ${KIND_ADVICE}`;

// a PR opens on a pending item; only a merge waits for the approval (#724). Whether an approval by delegation
// counts is the frozen check's to say, which reads the labels
const settled = (text) => APPROVAL.test(text) || isDelegatedApproval(text) || PENDING_WITH_WHY.test(text);

const opensItem = (line) => ITEM.test(line) || HEADING.test(line);

/** The lines of the list item or paragraph that holds line `at`: up to the items and headings around it. */
function itemAround(lines, at) {
  const before = lines.slice(0, at + 1).findLastIndex(opensItem);
  const after = lines.slice(at + 1).findIndex(opensItem);
  return lines.slice(Math.max(before, 0), after === -1 ? undefined : at + 1 + after).join("\n");
}

// a code span on one line: a mark quoted there is not a pending line
const LINE_SPAN = /(`+)[^`]*?\1/g;
/** `text` without the code spans that lie on one line. */
export const outsideSpans = (text) => text.replaceAll(LINE_SPAN, "");

/**
 * What `text` holds as still pending: the test files of each item with a `Pending Artem:` line, or the line
 * itself when its item names none. It reads all that follows the first exception heading, so a second
 * section or a line outside an item holds the merge too. It only ever refuses, so it masks no fenced block:
 * one never closed would hide the lines below it.
 */
export function pendingExceptions(text) {
  const from = text.search(FROZEN_EXCEPTION);
  if (from === -1) return [];
  const lines = removeComments(text.slice(from)).split("\n");
  const names = lines.flatMap((line, at) => {
    if (!PENDING_MARK.test(outsideSpans(line))) return [];
    const files = testFilesIn(itemAround(lines, at));
    return files.length > 0 ? files : [`"${line.trim()}"`];
  });
  return [...new Set(names)];
}

/**
 * What the `## Frozen-test exception` section's format lacks: a test file it names, and Artem's approval
 * or a pending line in the list items that name each. Whether those are the changed RED lines is the frozen check's to say.
 */
function frozenExceptionProblems(text) {
  if (!FROZEN_EXCEPTION.test(text)) return [];
  const lines = sectionLines(text, FROZEN_EXCEPTION);
  const files = testFilesIn(lines.join("\n"));
  if (files.length === 0) return [NO_TEST_FILE_ADVICE];
  const items = sectionListItems(text, FROZEN_EXCEPTION);
  const unapproved = files.filter((path) => !everyNaming(items, { path, files }, settled));
  return unapproved.length === 0 ? [] : [noApprovalAdvice(unapproved)];
}

/** The closing references of `text`, split into those that close against what the body says and the rest. */
export function closingReferences(text) {
  const partOf = references(text, PART_OF);
  // keyed in lower case, as GitHub reads `Owner/Repo#4` and `owner/repo#4` as one issue
  const offending = new Map();
  const closed = new Map();
  for (const match of text.matchAll(CLOSING)) {
    const ref = match[1];
    const key = ref.toLowerCase();
    if (offending.has(key)) continue;
    if (negatedAt(text, match.index) || partOf.has(key)) {
      offending.set(key, ref);
      closed.delete(key);
    } else if (!closed.has(key)) closed.set(key, ref);
  }
  return { offending: [...offending.values()], closed: [...closed.values()] };
}

/**
 * Checks a PR body for a closing keyword that closes an issue the body says it does not close, and, when
 * the body closes an issue, for a `## Left undone` section whose every bullet names its follow-up issue,
 * a `## Deviations` section, and an issue on every list item that says "deferred"; and, in any body, for
 * a `## Frozen-test exception` section that names its test files with Artem's approval, and their kind
 * of change, in each, or a `Pending Artem: <why>` line in place of the approval (#724).
 */
export function checkPrBody(body) {
  const text = body ?? "";
  const { offending, closed } = closingReferences(text);
  const prose = proseOf(text);
  const problems = [
    ...offending.map(partialPrAdvice),
    ...sectionProblems(prose, closed),
    ...deferredProblems(prose, closed),
    ...frozenExceptionProblems(prose),
  ];
  return problems.length === 0 ? { ok: true } : { ok: false, problems };
}

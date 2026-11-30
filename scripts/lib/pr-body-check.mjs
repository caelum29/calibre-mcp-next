// GitHub closes an issue on any closing keyword in a PR body (`close #N`), negated or not: PR #208's
// "It does not close #31 yet" closed #31 at merge (#213). This finds such keywords before the merge,
// and a closing body that hides what it left undone: PR #220 closed #32 with a criterion unmet (#228).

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

// The section a closing body lists what it left undone in: `none`, or one bullet per item with its
// follow-up issue. Only a body written with `## ` sections needs it, as the template and the pr skill
// both are; a one-line body is not held to a section it was never offered.
const SECTION = /^## /m;
const LEFT_UNDONE = /^##[ \t]+left undone[ \t]*$/im;
// the section ends at the next heading or at a CommonMark thematic break, which a footer follows
const SECTION_END = /^(?:## | {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$)/m;
const COMMENT = /<!--[\s\S]*?-->/g;
// a fenced block may quote a heading, as a diff of the PR template does
const FENCE = /^(`{3,}|~{3,})[\s\S]*?^\1[ \t]*$/gm;
const NONE = /^(?:[-*+][ \t]+)?none$/i;
// a top-level list item: unindented `-`, `*`, `+` or `1.`; indented lines belong to the item above
const ITEM = /^(?:[-*+]|\d+[.)])[ \t]+(.*)$/;
const ISSUE = new RegExp(REFERENCE);

/** The non-blank lines under `## Left undone` up to the next `## ` heading or thematic break, comments removed. */
function leftUndoneLines(text) {
  const heading = LEFT_UNDONE.exec(text);
  if (heading === null) return [];
  const rest = text.slice(heading.index + heading[0].length);
  const end = SECTION_END.exec(rest);
  const section = rest.slice(0, end === null ? undefined : end.index).replaceAll(COMMENT, "");
  return section.split("\n").filter((line) => line.trim() !== "");
}

/** The section's top-level list items, each as its first line's text and the whole item with its indented lines. */
function listItems(lines) {
  const items = [];
  for (const line of lines) {
    const item = ITEM.exec(line);
    if (item) items.push({ bullet: item[1].trim(), text: line });
    else if (items.length > 0) items.at(-1).text += `\n${line}`;
  }
  return items;
}

/** What a closing body lacks under `## Left undone`: the section, or an issue on each bullet. */
function leftUndoneProblems(body, closed) {
  // a body typed into GitHub's web form ends its lines with CRLF
  const text = body.replaceAll("\r\n", "\n").replaceAll(FENCE, "");
  if (closed.length === 0 || !SECTION.test(text)) return [];
  const refs = closed.join(", ");
  const lines = leftUndoneLines(text);
  if (lines.length === 1 && NONE.test(lines[0].trim())) return [];
  const items = listItems(lines);
  if (items.length === 0) return [missingSectionAdvice(refs)];
  return items.filter(({ text: item }) => !ISSUE.test(item)).map(({ bullet }) => bulletAdvice(bullet, refs));
}

const missingSectionAdvice = (refs) =>
  `\`## Left undone\` is missing or empty: this body closes ${refs}, so add the section with \`none\`, or one bullet per acceptance criterion or reviewer finding not done, each naming its follow-up issue (#N). A partial PR writes \`Refs ${refs}\` instead.`;

const bulletAdvice = (bullet, refs) =>
  `\`## Left undone\` bullet names no follow-up issue: "${bullet}". File the follow-up issue and link it (#N), or write \`Refs ${refs}\` instead of closing ${refs}.`;

/** The closing references of `text`, split into those that close against what the body says and the rest. */
function closingReferences(text) {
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
 * the body closes an issue, for a `## Left undone` section whose every bullet names its follow-up issue.
 */
export function checkPrBody(body) {
  const text = body ?? "";
  const { offending, closed } = closingReferences(text);
  const problems = [...offending.map(partialPrAdvice), ...leftUndoneProblems(text, closed)];
  return problems.length === 0 ? { ok: true } : { ok: false, problems };
}

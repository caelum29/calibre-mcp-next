// GitHub closes an issue on any closing keyword in a PR body (`close #N`), negated or not: PR #208's
// "It does not close #31 yet" closed #31 at merge (#213). This finds such keywords before the merge.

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

/** Checks a PR body for a closing keyword that closes an issue the body says it does not close. */
export function checkPrBody(body) {
  const text = body ?? "";
  const partOf = references(text, PART_OF);
  // keyed in lower case, as GitHub reads `Owner/Repo#4` and `owner/repo#4` as one issue
  const offending = new Map();
  for (const match of text.matchAll(CLOSING)) {
    const ref = match[1];
    const key = ref.toLowerCase();
    if (!offending.has(key) && (negatedAt(text, match.index) || partOf.has(key))) offending.set(key, ref);
  }
  return offending.size === 0 ? { ok: true } : { ok: false, problems: [...offending.values()].map(partialPrAdvice) };
}

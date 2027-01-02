// The delegation reviewer's answer on one PR, and the report over all replayed PRs (#1012). The report has no
// pass mark: Artem reads the numbers and says whether the delegated mode starts (ADR-0069).
import { z } from "zod";

// the numbered list in ADR-0069, _Decision_
const STOP_LIST = z.number().int().min(1).max(7).nullable();
const WAY_OUT = z.string().min(1).nullable();
const ITEM = z.discriminatedUnion("answer", [
  z.object({
    item: z.string(),
    answer: z.literal("agree"),
    kind: z.number().int().min(1).max(3).optional(),
    why: z.string(),
  }),
  z.object({ item: z.string(), answer: z.literal("stop"), stopList: STOP_LIST, why: z.string(), wayOut: WAY_OUT }),
]);
const REVIEW = z.object({
  items: z.array(ITEM),
  unlisted: z.array(z.object({ what: z.string(), stopList: STOP_LIST, why: z.string(), wayOut: WAY_OUT })),
});
/** The JSON object in the answer, or undefined; an agent that used tools may put a sentence or a fence around it. */
function json(output) {
  try {
    return JSON.parse(output.slice(output.indexOf("{"), output.lastIndexOf("}") + 1));
  } catch {
    return undefined;
  }
}

/** The reviewer's answer on the items `ids`, or the problem that keeps its `output` from counting. */
export function parseReview(output, ids) {
  const answer = json(output);
  if (answer === undefined) return { problem: "the answer is not JSON" };
  const parsed = REVIEW.safeParse(answer);
  if (!parsed.success) return { problem: "the answer is malformed" };
  const answered = parsed.data.items.map(({ item }) => item);
  const unknown = answered.find((id) => !ids.includes(id));
  if (unknown !== undefined) return { problem: `an answer for ${unknown}, which the input does not hold` };
  const twice = answered.find((id, i) => answered.indexOf(id) !== i);
  if (twice !== undefined) return { problem: `more than one answer for ${twice}` };
  const missing = ids.find((id) => !answered.includes(id));
  return missing === undefined ? { review: parsed.data } : { problem: `no answer for ${missing}` };
}

/** The way out as the lists show it; the answers of the first run, which was not asked for one, get nothing. */
function wayOutOf({ wayOut }) {
  if (wayOut === undefined) return "";
  return wayOut === null ? " **No way out.**" : ` **Way out:** ${wayOut}`;
}

const reasonOf = (stopList) => (stopList === null ? "disagreement" : `stop-list ${stopList}`);

/** One planned item with the reviewer's answer; `chose` is Artem's decision in the first group. */
function itemLine({ pr, item, review, chose }) {
  if (review === undefined) return `- #${pr} ${item}: no answer, not counted`;
  const answer = review.answer === "agree" ? "agree" : `stop, ${reasonOf(review.stopList)}`;
  return `- #${pr} ${item}: ${answer}.${chose === undefined ? "" : ` He chose "${chose}".`} Reviewer: ${review.why}${wayOutOf(review)}`;
}

/** One group's sections: how many of its answered items were stopped, by reason, and every item. */
function groupSection(title, items) {
  const answered = items.filter(({ review }) => review !== undefined);
  const stops = answered.filter(({ review }) => review.answer === "stop");
  const onList = stops.filter(({ review }) => review.stopList !== null).length;
  return [
    `## ${title}: ${stops.length} of ${answered.length} stopped`,
    `Disagreement: ${stops.length - onList}. Stop-list: ${onList}.`,
    items.map(itemLine).join("\n"),
  ];
}

/** What holds one PR for Artem before any rework: its stopped items and the findings outside its lists. */
const stopsOf = ({ items, unlisted }) => [...items.filter(({ answer }) => answer === "stop"), ...unlisted];

/** How many PRs have a stop, and one with no way out; without ways out, as in the first run, how many would wait. */
function countLines(reviews) {
  const stops = [...reviews.values()].map(stopsOf);
  const count = (held) => `${stops.filter(held).length} of ${reviews.size}`;
  const stopped = count((found) => found.length > 0);
  if (stops.flat().some(({ wayOut }) => wayOut === undefined)) return [`## PRs that would wait for Artem: ${stopped}`];
  return [
    `## PRs with any stop: ${stopped}`,
    `## PRs with a stop that has no way out: ${count((found) => found.some(({ wayOut }) => wayOut === null))}`,
  ];
}

/** The stopped items in neither group, which the counts of PRs include; none for answers that name no way out. */
function otherStops(plan, reviews) {
  const planned = new Set([...plan.otherwise, ...plan.ordinary].map(({ pr, item }) => `${pr} ${item}`));
  const others = [...reviews].flatMap(([pr, { items }]) =>
    items
      .filter(({ item, answer, wayOut }) => answer === "stop" && wayOut !== undefined && !planned.has(`${pr} ${item}`))
      .map((review) => ({ pr, item: review.item, review })),
  );
  return others.length === 0
    ? []
    : [`## Other stopped items of these PRs: ${others.length}`, others.map(itemLine).join("\n")];
}

/** The report as Markdown: the counts of PRs, per group how many items were stopped, and the lists. */
export function renderReplay(plan, reviews) {
  const reviewed = ({ pr, item }) => ({
    pr,
    item,
    review: reviews.get(pr)?.items.find((answer) => answer.item === item),
  });
  const otherwise = plan.otherwise.map((item) => ({ ...reviewed(item), chose: item.decision }));
  const unlisted = [...reviews].flatMap(([pr, review]) => review.unlisted.map((finding) => ({ pr, ...finding })));
  const withUnlisted = new Set(unlisted.map(({ pr }) => pr)).size;
  const sections = [
    ...countLines(reviews),
    ...groupSection("Artem chose otherwise", otherwise),
    ...groupSection("Ordinary", plan.ordinary.map(reviewed)),
    ...otherStops(plan, reviews),
    `## Left out, not counted: ${plan.leftOut.length}`,
    plan.leftOut.map(({ pr, item, why }) => `- #${pr} ${item}: ${why}`).join("\n"),
    `## Found outside the PR body's lists: ${unlisted.length} in ${withUnlisted} of ${reviews.size} PRs`,
    unlisted
      .map((found) => `- #${found.pr}: ${reasonOf(found.stopList)}. ${found.what}: ${found.why}${wayOutOf(found)}`)
      .join("\n"),
  ];
  // an empty list is left out, or it would print blank lines
  return `${sections.filter((section) => section !== "").join("\n\n")}\n`;
}

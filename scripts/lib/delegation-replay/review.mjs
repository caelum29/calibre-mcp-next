// The delegation reviewer's answer on one PR, and the report over all replayed PRs (#1012). The report has no
// pass mark: Artem reads the numbers and says whether the delegated mode starts (ADR-0068).
import { z } from "zod";

// the numbered list in ADR-0068, _Decision_
const STOP_LIST = z.number().int().min(1).max(6).nullable();
const ITEM = z.discriminatedUnion("answer", [
  z.object({
    item: z.string(),
    answer: z.literal("agree"),
    kind: z.number().int().min(1).max(3).optional(),
    why: z.string(),
  }),
  z.object({ item: z.string(), answer: z.literal("stop"), stopList: STOP_LIST, why: z.string() }),
]);
const REVIEW = z.object({
  items: z.array(ITEM),
  unlisted: z.array(z.object({ what: z.string(), stopList: STOP_LIST, why: z.string() })),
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

const reasonOf = (stopList) => (stopList === null ? "disagreement" : `stop-list ${stopList}`);

/** One planned item with the reviewer's answer; `chose` is Artem's decision in the first group. */
function itemLine({ pr, item, review, chose }) {
  if (review === undefined) return `- #${pr} ${item}: no answer, not counted`;
  const answer = review.answer === "agree" ? "agree" : `stop, ${reasonOf(review.stopList)}`;
  return `- #${pr} ${item}: ${answer}.${chose === undefined ? "" : ` He chose "${chose}".`} Reviewer: ${review.why}`;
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

/** The report as Markdown: how many PRs would wait, per group how many items were stopped, and the lists. */
export function renderReplay(plan, reviews) {
  const reviewed = ({ pr, item }) => ({
    pr,
    item,
    review: reviews.get(pr)?.items.find((answer) => answer.item === item),
  });
  const otherwise = plan.otherwise.map((item) => ({ ...reviewed(item), chose: item.decision }));
  const unlisted = [...reviews].flatMap(([pr, review]) => review.unlisted.map((finding) => ({ pr, ...finding })));
  const withUnlisted = new Set(unlisted.map(({ pr }) => pr)).size;
  const waiting = [...reviews.values()].filter(
    ({ items, unlisted: findings }) => findings.length > 0 || items.some(({ answer }) => answer === "stop"),
  ).length;
  const sections = [
    `## PRs that would wait for Artem: ${waiting} of ${reviews.size}`,
    ...groupSection("Artem chose otherwise", otherwise),
    ...groupSection("Ordinary", plan.ordinary.map(reviewed)),
    `## Left out, not counted: ${plan.leftOut.length}`,
    plan.leftOut.map(({ pr, item, why }) => `- #${pr} ${item}: ${why}`).join("\n"),
    `## Found outside the PR body's lists: ${unlisted.length} in ${withUnlisted} of ${reviews.size} PRs`,
    unlisted.map(({ pr, what, stopList, why }) => `- #${pr}: ${reasonOf(stopList)}. ${what}: ${why}`).join("\n"),
  ];
  // an empty list is left out, or it would print blank lines
  return `${sections.filter((section) => section !== "").join("\n\n")}\n`;
}

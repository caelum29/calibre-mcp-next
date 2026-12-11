// The Deviation backtest's verdict reader (#587): the classifier's answer is untrusted text, so it counts
// only when it is a JSON array with one well-formed verdict per item.
import { z } from "zod";

const VERDICT = z.object({
  item: z.string(),
  kind: z.enum(["deviation", "frozen"]),
  frozenKind: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]).optional(),
  label: z.enum(["routine", "critical"]),
  rule: z.string().min(1),
  why: z.string(),
});
// the rubric asks for a bare array; a model may still wrap it in a code fence
const FENCE = /^```(?:json)?[ \t]*\n([\s\S]*?)\n```$/;

/** The answer as JSON, or undefined when it is not. */
function json(output) {
  const text = output.trim();
  try {
    return JSON.parse(FENCE.exec(text)?.[1] ?? text);
  } catch {
    return undefined;
  }
}

/** What is wrong with `verdict` against the items, or undefined. */
function verdictProblem(verdict, sections, seen) {
  const section = sections.get(verdict.item);
  if (section === undefined) return `a verdict for ${verdict.item}, which the input does not hold`;
  if (seen.has(verdict.item)) return `more than one verdict for ${verdict.item}`;
  if (verdict.kind !== section) return `${verdict.item} is a ${section} item`;
  if (section === "frozen" && verdict.frozenKind === undefined) return `${verdict.item} has no frozenKind`;
  return undefined;
}

/** The well-formed verdicts in `answer`, or the problem with the first one that is not. */
function wellFormed(answer) {
  const verdicts = [];
  for (const [i, entry] of answer.entries()) {
    const parsed = VERDICT.safeParse(entry);
    if (!parsed.success) return { problem: `verdict ${i + 1} is malformed` };
    verdicts.push(parsed.data);
  }
  return { verdicts };
}

/** The classifier's verdicts on `items`, or the problem that keeps its `output` from counting. */
export function parseVerdicts(output, items) {
  const answer = json(output);
  if (answer === undefined) return { problem: "the answer is not JSON" };
  if (!Array.isArray(answer)) return { problem: "the answer is not a JSON array" };
  const formed = wellFormed(answer);
  if (formed.problem !== undefined) return formed;
  const sections = new Map(items.map(({ id, section }) => [id, section]));
  const seen = new Set();
  for (const verdict of formed.verdicts) {
    const problem = verdictProblem(verdict, sections, seen);
    if (problem !== undefined) return { problem };
    seen.add(verdict.item);
  }
  const missing = items.find(({ id }) => !seen.has(id));
  return missing === undefined ? formed : { problem: `no verdict for ${missing.id}` };
}

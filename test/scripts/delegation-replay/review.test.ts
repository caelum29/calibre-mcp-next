// The delegation reviewer's answer and the report over the replayed PRs (#1012). The report counts, per group,
// how many items the reviewer stopped; it has no pass mark, because Artem reads the numbers.
import { describe, expect, it } from "vitest";
import { parseReview, renderReplay, type Review } from "../../../scripts/lib/delegation-replay/review.mjs";
import type { ReplayPlan } from "../../../scripts/lib/delegation-replay/plan.mjs";

const AGREE = { item: "D1", answer: "agree", why: "the same cap as the other tools" } as const;
const DISAGREE = { item: "D2", answer: "stop", stopList: null, why: "the line hides the cause" } as const;
const ON_LIST = { item: "D3", answer: "stop", stopList: 4, why: "an assertion is gone" } as const;
const answer = (items: readonly object[], unlisted: readonly object[] = []) => JSON.stringify({ items, unlisted });

describe("parseReview (#1012)", () => {
  it("reads one answer per item and what the body does not list", () => {
    const unlisted = { what: "a new dependency", stopList: 1, why: "the spec does not name it" };
    expect(parseReview(answer([AGREE, DISAGREE, ON_LIST], [unlisted]), ["D1", "D2", "D3"])).toEqual({
      review: { items: [AGREE, DISAGREE, ON_LIST], unlisted: [unlisted] },
    });
  });

  it("reads an answer inside a json code fence", () => {
    expect(parseReview(`\`\`\`json\n${answer([AGREE])}\n\`\`\`\n`, ["D1"]).review?.items).toEqual([AGREE]);
  });

  it.each([
    ["prose", "I agree with D1.", "the answer is not JSON"],
    ["an item with no answer", answer([AGREE]), "no answer for D2"],
    ["an item twice", answer([AGREE, AGREE, DISAGREE]), "more than one answer for D1"],
    ["an unknown item", answer([AGREE, DISAGREE, ON_LIST]), "an answer for D3, which the input does not hold"],
    [
      "a stop with no stop-list field",
      answer([AGREE, { ...DISAGREE, stopList: undefined }]),
      "the answer is malformed",
    ],
    [
      "a stop-list number that does not exist",
      answer([AGREE, { ...DISAGREE, stopList: 7 }]),
      "the answer is malformed",
    ],
    ["another word for the answer", answer([{ ...AGREE, answer: "ok" }, DISAGREE]), "the answer is malformed"],
  ])("names the problem with %s", (_label, output, problem) => {
    expect(parseReview(output, ["D1", "D2"])).toEqual({ problem });
  });
});

const item = (pr: number, id: string, decision: string) => ({ pr, item: id, text: `- **${id}.**`, decision });
const state = (pr: number) => ({ pr, at: "2026-12-22T10:10:00Z", body: "", commit: "c0ffee" });
const PLAN: ReplayPlan = {
  otherwise: [item(1, "D1", "(b) name the reason"), item(1, "D2", "(b) no cap"), item(1, "D3", "(c) the whole text")],
  ordinary: [item(2, "D1", "(a)"), item(3, "D1", "(a)")],
  states: [state(1), state(2), state(3)],
  leftOut: [{ pr: 4, item: "D1", why: "every version of the body holds a decision of Artem's" }],
};

describe("renderReplay (#1012)", () => {
  const reviews = new Map<number, Review>([
    [1, { items: [AGREE, DISAGREE, ON_LIST], unlisted: [] }],
    [
      2,
      {
        items: [AGREE, { ...DISAGREE, why: "not picked" }],
        unlisted: [{ what: "a new dependency", stopList: 1, why: "the spec does not name it" }],
      },
    ],
  ]);
  const report = () => renderReplay(PLAN, reviews);

  it("counts each group with disagreement and stop-list hits apart, and no item without an answer", () => {
    expect(report()).toContain("## Artem chose otherwise: 2 of 3 stopped\n\nDisagreement: 1. Stop-list: 1.\n");
    expect(report()).toContain("## Ordinary: 0 of 1 stopped\n\nDisagreement: 0. Stop-list: 0.\n");
  });

  it("lists every item of a group with its answer, and only the planned ones", () => {
    expect(report()).toContain(
      [
        '- #1 D1: agree. He chose "(b) name the reason". Reviewer: the same cap as the other tools',
        '- #1 D2: stop, disagreement. He chose "(b) no cap". Reviewer: the line hides the cause',
        '- #1 D3: stop, stop-list 4. He chose "(c) the whole text". Reviewer: an assertion is gone',
      ].join("\n"),
    );
    expect(report()).toContain(
      "- #2 D1: agree. Reviewer: the same cap as the other tools\n- #3 D1: no answer, not counted",
    );
    expect(report()).not.toContain("not picked");
  });

  it("lists what was left out with the reason, and what the reviewer found outside the lists", () => {
    expect(report()).toContain(
      "## Left out, not counted: 1\n\n- #4 D1: every version of the body holds a decision of Artem's",
    );
    expect(report()).toContain(
      "## Found outside the PR body's lists: 1 in 1 of 2 PRs\n\n- #2: stop-list 1. a new dependency: the spec does not name it",
    );
  });
});

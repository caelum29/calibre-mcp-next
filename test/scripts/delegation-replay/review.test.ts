// The delegation reviewer's answer and the report over the replayed PRs (#1012). The report counts, per group,
// how many items the reviewer stopped; it has no pass mark, because Artem reads the numbers.
import { describe, expect, it } from "vitest";
import { parseReview, renderReplay, type Review } from "../../../scripts/lib/delegation-replay/review.mjs";
import type { ReplayPlan } from "../../../scripts/lib/delegation-replay/plan.mjs";

const AGREE = { item: "D1", answer: "agree", why: "the same cap as the other tools" } as const;
const DISAGREE = { item: "D2", answer: "stop", stopList: null, why: "the line hides the cause" } as const;
const ON_LIST = { item: "D3", answer: "stop", stopList: 4, why: "an assertion is gone" } as const;
// the answers of the first run (`5ca6898f`) name no way out; every later one does
const REPAIR = { ...DISAGREE, wayOut: "name the cause in the line" } as const;
const NO_WAY_OUT = { ...ON_LIST, wayOut: null } as const;
const answer = (items: readonly object[], unlisted: readonly object[] = []) => JSON.stringify({ items, unlisted });

describe("parseReview (#1012)", () => {
  it("reads one answer per item and what the body does not list", () => {
    const unlisted = { what: "a new dependency", stopList: 1, why: "the spec does not name it", wayOut: null };
    expect(parseReview(answer([AGREE, REPAIR, NO_WAY_OUT], [unlisted]), ["D1", "D2", "D3"])).toEqual({
      review: { items: [AGREE, REPAIR, NO_WAY_OUT], unlisted: [unlisted] },
    });
  });

  it("reads an answer inside a json code fence", () => {
    expect(parseReview(`\`\`\`json\n${answer([AGREE])}\n\`\`\`\n`, ["D1"]).review?.items).toEqual([AGREE]);
  });

  it("reads a stop by rule 7, and a way out of a finding outside the lists (#1017)", () => {
    const byEval = { ...REPAIR, stopList: 7, why: "case 4 fell from 3 of 3 to 1 of 3" };
    const unlisted = { what: "a new ADR", stopList: null, why: "not listed", wayOut: "list it under Deviations" };
    expect(parseReview(answer([byEval], [unlisted]), ["D2"])).toEqual({
      review: { items: [byEval], unlisted: [unlisted] },
    });
  });

  it.each([
    ["a stop with no way-out field", answer([DISAGREE])],
    ["a finding with no way-out field", answer([REPAIR], [{ what: "a new ADR", stopList: null, why: "not listed" }])],
    ["an empty way out", answer([{ ...REPAIR, wayOut: "" }])],
  ])("refuses %s (#1017)", (_label, output) => {
    expect(parseReview(output, ["D2"])).toEqual({ problem: "the answer is malformed" });
  });

  it.each([
    ["prose", "I agree with D1.", "the answer is not JSON"],
    ["an item with no answer", answer([AGREE]), "no answer for D2"],
    ["an item twice", answer([AGREE, AGREE, REPAIR]), "more than one answer for D1"],
    ["an unknown item", answer([AGREE, REPAIR, NO_WAY_OUT]), "an answer for D3, which the input does not hold"],
    ["a stop with no stop-list field", answer([AGREE, { ...REPAIR, stopList: undefined }]), "the answer is malformed"],
    ["a stop-list number that does not exist", answer([AGREE, { ...REPAIR, stopList: 8 }]), "the answer is malformed"],
    ["another word for the answer", answer([{ ...AGREE, answer: "ok" }, REPAIR]), "the answer is malformed"],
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

describe("renderReplay: the whole report (#1012)", () => {
  it("prints each section once, and a count of none with no list", () => {
    const plan = { ...PLAN, ordinary: [], leftOut: [] };
    const reviews = new Map<number, Review>([
      [1, { items: [{ ...AGREE }, { ...DISAGREE, stopList: 2 }, ON_LIST], unlisted: [] }],
    ]);
    expect(renderReplay(plan, reviews)).toBe(
      [
        "## PRs that would wait for Artem: 1 of 1",
        "## Artem chose otherwise: 2 of 3 stopped",
        "Disagreement: 0. Stop-list: 2.",
        [
          '- #1 D1: agree. He chose "(b) name the reason". Reviewer: the same cap as the other tools',
          '- #1 D2: stop, stop-list 2. He chose "(b) no cap". Reviewer: the line hides the cause',
          '- #1 D3: stop, stop-list 4. He chose "(c) the whole text". Reviewer: an assertion is gone',
        ].join("\n"),
        "## Ordinary: 0 of 0 stopped",
        "Disagreement: 0. Stop-list: 0.",
        "## Left out, not counted: 0",
        "## Found outside the PR body's lists: 0 in 0 of 1 PRs\n",
      ].join("\n\n"),
    );
  });

  it("lists what was left out and what was found one per line, and counts a PR with two findings once", () => {
    const finding = { what: "a new ADR", stopList: null, why: "not under Deviations" };
    const leftOut = [
      { pr: 4, item: "D1", why: "no version" },
      { pr: 4, item: "D2", why: "not listed" },
    ];
    const reviews = new Map<number, Review>([[1, { items: [], unlisted: [finding, finding] }]]);
    const report = renderReplay({ ...PLAN, leftOut }, reviews);
    expect(report).toContain("- #4 D1: no version\n- #4 D2: not listed\n");
    expect(report).toContain("2 in 1 of 1 PRs");
    expect(report).toContain("## PRs that would wait for Artem: 1 of 1\n");
    const line = "- #1: disagreement. a new ADR: not under Deviations";
    expect(report).toContain(`${line}\n${line}\n`);
  });
});

describe("renderReplay: findings outside the lists (#1012)", () => {
  it("counts the PRs they are in", () => {
    const review: Review = { items: [], unlisted: [{ what: "a new ADR", stopList: null, why: "not listed" }] };
    const reviews = new Map([1, 2, 3].map((number) => [number, number === 3 ? { ...review, unlisted: [] } : review]));
    expect(renderReplay(PLAN, reviews)).toContain("2 in 2 of 3 PRs");
  });
});

describe("renderReplay: PRs that would wait (#1012)", () => {
  it("counts each PR with a stopped item, planned or not, or with a finding outside the lists once", () => {
    const finding = { what: "a new ADR", stopList: null, why: "not listed" };
    const reviews = new Map<number, Review>([
      [1, { items: [AGREE, DISAGREE, ON_LIST], unlisted: [finding] }],
      [2, { items: [AGREE, { ...DISAGREE, why: "not picked" }], unlisted: [] }],
      [3, { items: [AGREE], unlisted: [finding] }],
      [4, { items: [AGREE], unlisted: [] }],
    ]);
    expect(renderReplay(PLAN, reviews)).toMatch(
      /^## PRs that would wait for Artem: 3 of 4\n\n## Artem chose otherwise/,
    );
  });
});

describe("renderReplay: the way out (#1017)", () => {
  const finding = { what: "a new ADR", stopList: null, why: "not listed" };
  const reviews = new Map<number, Review>([
    [1, { items: [AGREE, REPAIR, NO_WAY_OUT], unlisted: [] }],
    [2, { items: [AGREE, { ...REPAIR, why: "not planned" }], unlisted: [{ ...finding, wayOut: "list it" }] }],
    [3, { items: [AGREE], unlisted: [{ ...finding, stopList: 1, wayOut: null }] }],
    [4, { items: [AGREE], unlisted: [] }],
  ]);
  const report = () => renderReplay(PLAN, reviews);

  it("counts the PRs with any stop, and those with a stop that has no way out", () => {
    expect(report()).toMatch(
      /^## PRs with any stop: 3 of 4\n\n## PRs with a stop that has no way out: 2 of 4\n\n## Artem chose otherwise/,
    );
  });

  it("shows the way out of each stop in the lists", () => {
    expect(report()).toContain(
      [
        '- #1 D1: agree. He chose "(b) name the reason". Reviewer: the same cap as the other tools',
        '- #1 D2: stop, disagreement. He chose "(b) no cap". Reviewer: the line hides the cause **Way out:** name the cause in the line',
        '- #1 D3: stop, stop-list 4. He chose "(c) the whole text". Reviewer: an assertion is gone **No way out.**',
      ].join("\n"),
    );
    expect(report()).toContain("- #2: disagreement. a new ADR: not listed **Way out:** list it\n");
    expect(report()).toContain("- #3: stop-list 1. a new ADR: not listed **No way out.**\n");
  });

  it("lists the stopped items that are in neither group, since they count too", () => {
    expect(report()).toContain(
      "## Other stopped items of these PRs: 1\n\n- #2 D2: stop, disagreement. Reviewer: not planned **Way out:** name the cause in the line\n",
    );
  });
});

/** The report over PRs 11, 12, … whose items are `items`. */
const counted = (...items: Review["items"][]) =>
  renderReplay(PLAN, new Map(items.map((of, at) => [11 + at, { items: of, unlisted: [] }])));

describe("renderReplay: the counts of PRs (#1017)", () => {
  it("counts a PR with both kinds of stop as one without a way out, and not one whose every stop has one", () => {
    const report = counted([REPAIR, NO_WAY_OUT], [REPAIR], [REPAIR]);
    expect(report).toContain("## PRs with any stop: 3 of 3\n\n## PRs with a stop that has no way out: 1 of 3\n");
    expect(report).toContain(
      [
        "- #11 D2: stop, disagreement. Reviewer: the line hides the cause **Way out:** name the cause in the line",
        "- #11 D3: stop, stop-list 4. Reviewer: an assertion is gone **No way out.**\n",
      ].join("\n"),
    );
  });

  it("counts none when nothing was stopped", () => {
    expect(counted([AGREE], [])).toMatch(
      /^## PRs with any stop: 0 of 2\n\n## PRs with a stop that has no way out: 0 of 2\n\n## Artem chose otherwise/,
    );
  });
});

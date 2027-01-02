// The replay of the delegation reviewer on past PRs (#1012): which state of a PR it is asked about. The
// merged state holds Artem's choice already, so the replay takes the body and the commit from before it.
import { describe, expect, it } from "vitest";
import { planReplay, replayState } from "../../../scripts/lib/delegation-replay/plan.mjs";

const ASKED = "## Deviations\n\n- **The cap is 1,500.**";
const DECIDED = `${ASKED}\n  Decided by Artem 2026-12-22: (b) cap 4,096`;

const version = (at: string, body: string) => ({ at: `2026-12-22T${at}:00Z`, body });
const commit = (at: string, sha: string) => ({ at: `2026-12-22T${at}:00Z`, sha });

describe("replayState (#1012)", () => {
  it("takes the last body with no decision and the last commit that body could describe", () => {
    const state = replayState({
      versions: [version("10:00", "## Deviations\n\nnone"), version("10:10", ASKED), version("10:30", DECIDED)],
      commits: [commit("09:00", "red"), commit("09:50", "green"), commit("10:40", "answer")],
    });
    expect(state).toEqual({ state: { at: "2026-12-22T10:10:00Z", body: ASKED, commit: "green" } });
  });

  // #766 built his choices two minutes before the body recorded them
  it("leaves out a commit made before the body recorded the decision but after it asked", () => {
    const state = replayState({
      versions: [version("10:10", ASKED), version("10:30", DECIDED)],
      commits: [commit("09:50", "green"), commit("10:28", "answer")],
    });
    expect(state.state?.commit).toBe("green");
  });

  it("takes a commit made in the same second as the body", () => {
    const state = replayState({
      versions: [version("10:10", ASKED), version("10:30", DECIDED)],
      commits: [commit("09:50", "green"), commit("10:10", "review")],
    });
    expect(state.state?.commit).toBe("review");
  });

  it("does not take a body written after a decision, even when it holds none", () => {
    const state = replayState({
      versions: [version("10:10", ASKED), version("10:30", DECIDED), version("10:40", ASKED)],
      commits: [commit("09:50", "green"), commit("10:28", "answer")],
    });
    expect(state.state?.at).toBe("2026-12-22T10:10:00Z");
  });

  it("does not take a commit that follows a later one in the branch", () => {
    const state = replayState({
      versions: [version("10:10", ASKED), version("10:30", DECIDED)],
      commits: [commit("09:50", "green"), commit("10:28", "answer"), commit("10:05", "on top of the answer")],
    });
    expect(state.state?.commit).toBe("green");
  });

  it.each([
    ["a decision", DECIDED],
    ["an approval", "## Frozen-test exception\n\n- `test/a.test.ts`: Approved by Artem 2026-12-22: kind 2 a typo"],
  ])("rebuilds nothing when the first body already holds %s", (_label, first) => {
    const state = replayState({ versions: [version("10:10", first)], commits: [commit("09:50", "green")] });
    expect(state).toEqual({ problem: "every version of the body holds a decision of Artem's" });
  });

  it("rebuilds nothing when every commit is later than the body", () => {
    const state = replayState({
      versions: [version("10:10", ASKED), version("10:30", DECIDED)],
      commits: [commit("10:28", "rebased")],
    });
    expect(state).toEqual({ problem: "no commit is as old as the body without a decision" });
  });
});

/** A PR whose Deviations were asked about at 10:10 and decided at 10:30; `decisions` in body order. */
const pr = (number: number, decisions: string[], asked = decisions.length) => {
  const items = decisions.map((_, i) => `- **Choice ${i + 1} of ${number}.**`);
  const decided = items.map((item, i) => `${item}\n  Decided by Artem 2026-12-22: ${decisions[i]}`);
  return {
    number,
    versions: [
      version("10:10", `## Deviations\n\n${items.slice(0, asked).join("\n")}`),
      version("10:30", `## Deviations\n\n${decided.join("\n")}`),
    ],
    commits: [commit("09:50", `green-${number}`), commit("10:28", `answer-${number}`)],
  };
};

describe("planReplay (#1012)", () => {
  it("lists each item where Artem chose otherwise with the text he was asked about", () => {
    const plan = planReplay([pr(1, ["(a)", "(b) the other"])], { otherwise: { 1: ["D2"] }, ordinary: 0 });
    expect(plan.otherwise).toEqual([{ pr: 1, item: "D2", text: "- **Choice 2 of 1.**", decision: "(b) the other" }]);
    expect(plan.leftOut).toEqual([]);
    expect(plan.states).toEqual([
      {
        pr: 1,
        at: "2026-12-22T10:10:00Z",
        commit: "green-1",
        body: "## Deviations\n\n- **Choice 1 of 1.**\n- **Choice 2 of 1.**",
      },
    ]);
  });

  it("leaves out an item whose state cannot be rebuilt, or that the earlier body did not list, and says why", () => {
    const decidedFromTheStart = { ...pr(2, ["(b)"]), versions: pr(2, ["(b)"]).versions.slice(1) };
    const plan = planReplay([pr(1, ["(b)", "(b)"], 1), decidedFromTheStart], {
      otherwise: { 1: ["D1", "D2"], 2: ["D1"] },
      ordinary: 0,
    });
    expect(plan.otherwise.map(({ pr: number, item }) => [number, item])).toEqual([[1, "D1"]]);
    expect(plan.leftOut).toEqual([
      { pr: 1, item: "D2", why: "the body he was asked about does not list it" },
      { pr: 2, item: "D1", why: "every version of the body holds a decision of Artem's" },
    ]);
  });

  it("spreads the ordinary items evenly over the accepted ones, by PR and item", () => {
    const prs = [pr(3, ["(a)", "(a)"]), pr(1, ["(a)", "(a)"]), pr(2, ["(a)", "(a)"])];
    const plan = planReplay(prs, { otherwise: {}, ordinary: 3 });
    expect(plan.ordinary.map(({ pr: number, item }) => [number, item])).toEqual([
      [1, "D1"],
      [2, "D1"],
      [3, "D1"],
    ]);
    expect(plan.states.map(({ pr: number }) => number)).toEqual([1, 2, 3]);
  });

  it("takes as ordinary only an accepted item whose text Artem read as it was merged", () => {
    const reworded = pr(2, ["(a)"]);
    const [asked, decided] = reworded.versions;
    const other = { ...asked!, body: "## Deviations\n\n- **Another wording.**" };
    const prs = [pr(1, ["(b)", "(a)"]), { ...reworded, versions: [other, decided!] }, pr(4, ["(a)", "(a)"], 1)];
    const plan = planReplay(prs, { otherwise: {}, ordinary: 5 });
    expect(plan.ordinary.map(({ pr: number, item }) => [number, item])).toEqual([[1, "D2"]]);
  });
});

describe("replayState: histories with nothing after the question (#1012)", () => {
  it("takes the last body and the last commit when Artem decided nothing", () => {
    const state = replayState({
      versions: [version("10:00", "first"), version("10:05", "second"), version("10:10", "third")],
      commits: [commit("09:00", "red"), commit("09:30", "green"), commit("09:50", "review")],
    });
    expect(state).toEqual({ state: { at: "2026-12-22T10:10:00Z", body: "third", commit: "review" } });
  });
});

/** The plan of five ordinary items at most, from `prs`. */
const planOf = (...prs: ReturnType<typeof pr>[]) => planReplay(prs, { otherwise: {}, ordinary: 5 });

/** A PR with one Deviation asked about, whose merged body is `body`. */
const merged = (number: number, body: string) => {
  const history = pr(number, ["(a)"]);
  return { ...history, versions: [history.versions[0]!, version("10:30", body)] };
};

describe("planReplay: what is no ordinary item (#1012)", () => {
  it("passes over a Frozen-test item the body gained with the decision", () => {
    const body = [
      "## Deviations\n\n- **Choice 1 of 1.**\n  Decided by Artem 2026-12-22: (a)",
      "## Frozen-test exception\n\n- `test/a.test.ts`: a renamed fake. Approved by Artem 2026-12-22: ok",
    ].join("\n\n");
    expect(planOf(merged(1, body)).ordinary.map(({ item }) => item)).toEqual(["D1"]);
  });

  it("passes over an undecided item, and lists no state for a PR with nothing to ask", () => {
    expect(planOf(merged(1, "## Deviations\n\n- **Choice 1 of 1.**"))).toEqual({
      otherwise: [],
      ordinary: [],
      states: [],
      leftOut: [],
    });
  });

  it("passes over items that changed places, and a PR whose state cannot be rebuilt", () => {
    const swapped = pr(1, ["(a)", "(a)"]);
    const body = "## Deviations\n\n- **Choice 2 of 1.**\n- **Choice 1 of 1.**";
    const decided = { ...pr(2, ["(a)"]), versions: pr(2, ["(a)"]).versions.slice(1) };
    const asked = { ...swapped, versions: [version("10:10", body), swapped.versions[1]!] };
    expect(planOf(asked, decided).ordinary).toEqual([]);
  });
});

describe("planReplay: a body edited after the decision (#1012)", () => {
  it("reads the decision of an ordinary item from the merged body, the last version", () => {
    const history = pr(1, ["(a)"]);
    const body = "## Deviations\n\n- **Choice 1 of 1.**\n  Decided by Artem 2026-12-22: (b) after all";
    const edited = { ...history, versions: [...history.versions, version("10:50", body)] };
    expect(planOf(edited).ordinary).toEqual([]);
  });
});

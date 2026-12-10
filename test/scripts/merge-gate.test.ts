// The merge gate's decision and its `gh` calls (ADR-0048). `gh` is the system boundary, so the runner is a
// recording fake; the policy behind the decision is tested in merge-policy.test.ts.
import { describe, expect, it } from "vitest";
import {
  applyDecision,
  gateDecision,
  LABEL_MERGE,
  LABEL_PARK,
  MARKER,
  type GateDecision,
  type GhRun,
} from "../../scripts/lib/merge-gate.mjs";

const NONE_BODY = "## Deviations\n\nnone\n";
const pr = { draft: false, base: "main", author: "caelum29", fork: false, body: NONE_BODY };
const SOFT = ["src/app/x.ts"];

describe("gateDecision", () => {
  it("auto-merges a ready soft PR from Artem's account", () => {
    expect(gateDecision({ pr, files: SOFT })).toMatchObject({ merge: true, label: LABEL_MERGE });
  });

  it("lists the Deviations the policy decided in the comment", () => {
    const body = "## Deviations\n\n- a new limit\n- a skip reason\n";
    const { comment } = gateDecision({ pr: { ...pr, body }, files: SOFT });
    expect(comment).toContain("- a new limit\n- a skip reason");
  });

  it.each([
    ["a draft", { draft: true }, "the PR is a draft"],
    ["a base other than main", { base: "release" }, "the PR's base is release, not main"],
    ["a stranger's PR", { author: "mallory" }, "its author mallory is not one of caelum29"],
    ["a fork", { fork: true }, "the PR comes from a fork"],
  ])("parks %s", (_name, change, reason) => {
    const decision = gateDecision({ pr: { ...pr, ...change }, files: SOFT });
    expect(decision).toMatchObject({ merge: false, label: LABEL_PARK });
    expect(decision.comment).toContain(reason);
  });

  it("parks a PR the policy parks, with the policy's reason", () => {
    const { comment, merge } = gateDecision({ pr, files: ["package.json"] });
    expect(merge).toBe(false);
    expect(comment).toContain("package.json (root files: dependencies, toolchain and settings)");
  });

  it("opens every comment with the marker that finds it again", () => {
    expect(gateDecision({ pr, files: SOFT }).comment.startsWith(MARKER)).toBe(true);
  });

  it("treats a missing body as no Deviations", () => {
    expect(gateDecision({ pr: { ...pr, body: null }, files: SOFT }).merge).toBe(true);
  });
});

type Reply = Partial<GhRun>;

/** A `gh` that records its calls and answers from `replies`, keyed by the first words of the call. */
function fakeGh(replies: Record<string, Reply> = {}) {
  const calls: string[][] = [];
  const run = (args: string[]): GhRun => {
    calls.push(args);
    const key = Object.keys(replies).find((prefix) => args.join(" ").startsWith(prefix));
    const reply: Reply = key === undefined ? {} : (replies[key] ?? {});
    return { status: 0, stdout: "", stderr: "", ...reply };
  };
  return { calls, run, called: (prefix: string) => calls.filter((call) => call.join(" ").startsWith(prefix)) };
}

const merge: GateDecision = { merge: true, label: LABEL_MERGE, comment: `${MARKER}\nok` };
const park: GateDecision = { merge: false, label: LABEL_PARK, comment: `${MARKER}\nno` };
const apply = (decision: GateDecision, gh: ReturnType<typeof fakeGh>) =>
  applyDecision({ repo: "o/r", number: 7, decision, run: gh.run });

describe("applyDecision", () => {
  it("swaps the labels, so a PR holds exactly one", () => {
    const gh = fakeGh();
    apply(merge, gh);
    expect(gh.called("pr edit")).toEqual([
      ["pr", "edit", "7", "--add-label", LABEL_MERGE, "--remove-label", LABEL_PARK],
    ]);
  });

  it("creates the comment when the PR has none", () => {
    const gh = fakeGh();
    apply(merge, gh);
    expect(gh.called("api -X POST repos/o/r/issues/7/comments")).toHaveLength(1);
  });

  it("edits its own comment instead of adding another", () => {
    const gh = fakeGh({ "api --paginate repos/o/r/issues/7/comments": { stdout: "55\n" } });
    apply(merge, gh);
    expect(gh.called("api -X PATCH repos/o/r/issues/comments/55")).toHaveLength(1);
    expect(gh.called("api -X POST")).toHaveLength(0);
  });

  it("turns auto-merge on for a PR let through", () => {
    const gh = fakeGh();
    apply(merge, gh);
    expect(gh.called("pr merge")).toEqual([["pr", "merge", "7", "--auto", "--squash"]]);
  });

  it("merges now when GitHub says the PR is already clean", () => {
    const gh = fakeGh({ "pr merge 7 --auto": { status: 1, stderr: "Pull request is in clean status" } });
    apply(merge, gh);
    expect(gh.called("pr merge")).toEqual([
      ["pr", "merge", "7", "--auto", "--squash"],
      ["pr", "merge", "7", "--squash"],
    ]);
  });

  it("does not merge by hand when auto-merge fails for another reason", () => {
    const gh = fakeGh({ "pr merge 7 --auto": { status: 1, stderr: "Auto merge is not allowed" } });
    apply(merge, gh);
    expect(gh.called("pr merge")).toHaveLength(1);
  });

  it("turns auto-merge off for a parked PR, since a push leaves an earlier one on", () => {
    const gh = fakeGh();
    apply(park, gh);
    expect(gh.called("pr merge")).toEqual([["pr", "merge", "7", "--disable-auto"]]);
  });
});

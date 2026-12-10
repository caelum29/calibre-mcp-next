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

describe("gateDecision: what the comment says", () => {
  it("names the reasons of a parked PR, one bullet each", () => {
    const { comment } = gateDecision({ pr: { ...pr, author: "mallory", fork: true }, files: SOFT });
    expect(comment).toBe(
      `${MARKER}\n**merge-gate: park.** Artem merges this PR himself:\n\n- its author mallory is not one of caelum29\n- the PR comes from a fork\n`,
    );
  });

  it("says a let-through PR has no undecided Deviations, and how to stop it", () => {
    const { comment } = gateDecision({ pr, files: SOFT });
    expect(comment).toBe(
      `${MARKER}\n**merge-gate: auto-merge.** Only soft paths changed, so GitHub merges this PR once the required checks pass (ADR-0048). It has no undecided Deviations.\n\nTo stop it: \`gh pr merge --disable-auto\`.\n`,
    );
  });

  it("tells Artem he can overturn the Deviations it decided", () => {
    const body = "## Deviations\n\n- a limit\n";
    const { comment } = gateDecision({ pr: { ...pr, body }, files: SOFT });
    expect(comment).toContain(
      "The policy decided these Deviations as built:\n\n- a limit\n\nArtem can overturn any of them after the merge.",
    );
  });
});

describe("applyDecision: the gh calls", () => {
  it("creates both labels with their colour and description, forcing an update", () => {
    const gh = fakeGh();
    apply(merge, gh);
    expect(gh.called("label create")).toEqual([
      [
        "label",
        "create",
        LABEL_MERGE,
        "--color",
        "0e8a16",
        "--description",
        "The merge gate let GitHub auto-merge this PR (ADR-0048)",
        "--force",
      ],
      [
        "label",
        "create",
        LABEL_PARK,
        "--color",
        "d93f0b",
        "--description",
        "The merge gate parked this PR: Artem merges it (ADR-0048)",
        "--force",
      ],
    ]);
  });

  it("posts the comment with its text", () => {
    const gh = fakeGh();
    apply(merge, gh);
    expect(gh.called("api -X POST")).toEqual([
      ["api", "-X", "POST", "repos/o/r/issues/7/comments", "-f", `body=${merge.comment}`],
    ]);
  });

  it("looks its comment up by the marker, over every page", () => {
    const gh = fakeGh();
    apply(merge, gh);
    expect(gh.called("api --paginate")).toEqual([
      [
        "api",
        "--paginate",
        "repos/o/r/issues/7/comments",
        "--jq",
        `.[] | select(.body | startswith("${MARKER}")) | .id`,
      ],
    ]);
  });

  it("edits the first of several gate comments, whatever whitespace gh prints around the ids", () => {
    const gh = fakeGh({ "api --paginate": { stdout: "  55\n77\n" } });
    apply(merge, gh);
    expect(gh.called("api -X PATCH")).toEqual([
      ["api", "-X", "PATCH", "repos/o/r/issues/comments/55", "-f", `body=${merge.comment}`],
    ]);
  });

  it("swaps the labels the other way for a parked PR", () => {
    const gh = fakeGh();
    apply(park, gh);
    expect(gh.called("pr edit")).toEqual([
      ["pr", "edit", "7", "--add-label", LABEL_PARK, "--remove-label", LABEL_MERGE],
    ]);
  });
});

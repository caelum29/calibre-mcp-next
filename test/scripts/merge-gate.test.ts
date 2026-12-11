// The merge gate's decision and its `gh` calls (ADR-0048). `gh` is the system boundary, so the runner is a
// recording fake; the policy behind the decision is tested in merge-policy.test.ts.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  applyDecision,
  failedDecision,
  gateDecision,
  LABEL_MERGE,
  LABEL_PARK,
  MARKER,
  prFromApi,
  type GateDecision,
  type GhRun,
} from "../../scripts/lib/merge-gate.mjs";

const NONE_BODY = "## Deviations\n\nnone\n";
const pr = { draft: false, base: "main", author: "caelum29", fork: false, body: NONE_BODY, changedFiles: 1 };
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

describe("gateDecision: a file list that may be cut short", () => {
  it("parks a PR whose listing is shorter than the API's count of changed files", () => {
    const decision = gateDecision({ pr: { ...pr, changedFiles: 5 }, files: SOFT });
    expect(decision.merge).toBe(false);
    expect(decision.comment).toContain("the file list may be incomplete (1 listed, 5 changed, cap 3000)");
  });

  it("parks a PR of the API's cap or more files, whose list the API cuts", () => {
    const files = Array.from({ length: 3000 }, (_, index) => `src/app/f${index}.ts`);
    expect(gateDecision({ pr: { ...pr, changedFiles: 3000 }, files }).merge).toBe(false);
  });

  it("lets a list through that holds a rename's second name", () => {
    expect(gateDecision({ pr: { ...pr, changedFiles: 1 }, files: ["src/app/new.ts", "src/app/old.ts"] }).merge).toBe(
      true,
    );
  });

  it("parks a PR whose count of changed files is unknown", () => {
    expect(gateDecision({ pr: { ...pr, changedFiles: undefined }, files: SOFT }).merge).toBe(false);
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

  it("keeps an @mention in a file name or Deviation from pinging anyone", () => {
    const decision = gateDecision({ pr: { ...pr, fork: true }, files: [".github/@artem.yml"] });
    // the second assertion holds a zero-width space (U+200B) between the @ and the name
    expect(decision.comment).not.toContain("@artem");
    expect(decision.comment).toContain("@​artem");
  });
});

describe("prFromApi", () => {
  const api = {
    draft: false,
    base: { ref: "main", repo: { full_name: "o/r" } },
    head: { repo: { full_name: "o/r" } },
    user: { login: "caelum29" },
    body: "text",
    changed_files: 4,
  };

  it("reads the fields the gate judges", () => {
    expect(prFromApi(api)).toEqual({
      draft: false,
      base: "main",
      author: "caelum29",
      fork: false,
      body: "text",
      changedFiles: 4,
    });
  });

  it("calls a PR from another repo a fork", () => {
    expect(prFromApi({ ...api, head: { repo: { full_name: "mallory/r" } } }).fork).toBe(true);
  });

  it("calls a PR with a head repo but no base repo a fork", () => {
    expect(prFromApi({ head: { repo: { full_name: "o/r" } } }).fork).toBe(true);
  });

  it("calls a PR whose head repo is gone a fork", () => {
    expect(prFromApi({ ...api, head: { repo: null } }).fork).toBe(true);
  });

  it("counts a PR with no draft flag as a draft", () => {
    expect(prFromApi({ ...api, draft: undefined }).draft).toBe(true);
  });

  it("gives an empty answer no author, no base and an empty body", () => {
    expect(prFromApi({})).toMatchObject({ author: "", base: "", body: "", fork: true, draft: true });
  });
});

describe("failedDecision", () => {
  it("parks the PR and says why the gate could not read it", () => {
    const decision = failedDecision("HTTP 502");
    expect(decision).toMatchObject({ merge: false, label: LABEL_PARK });
    expect(decision.comment).toContain("- the gate could not read the PR: HTTP 502");
  });
});

describe("merge-gate.yml", () => {
  it("reads the label the gate sets, so a rename of either breaks a test and not the CI after a merge", () => {
    const workflow = readFileSync(new URL("../../.github/workflows/merge-gate.yml", import.meta.url), "utf8");
    expect(workflow).toContain(`'${LABEL_MERGE}'`);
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
const AUTO_ON = { "pr view": { stdout: "true\n" } };

describe("applyDecision: a PR let through", () => {
  it("swaps the labels, so a PR holds exactly one", () => {
    const gh = fakeGh();
    apply(merge, gh);
    expect(gh.called("pr edit")).toEqual([
      ["pr", "edit", "7", "--add-label", LABEL_MERGE, "--remove-label", LABEL_PARK],
    ]);
  });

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

  it("creates the comment when the PR has none, with its text", () => {
    const gh = fakeGh();
    apply(merge, gh);
    expect(gh.called("api -X POST")).toEqual([
      ["api", "-X", "POST", "repos/o/r/issues/7/comments", "-f", `body=${merge.comment}`],
    ]);
  });

  it("looks its comment up by the marker and by the bot that writes it, over every page", () => {
    const gh = fakeGh();
    apply(merge, gh);
    expect(gh.called("api --paginate")).toEqual([
      [
        "api",
        "--paginate",
        "repos/o/r/issues/7/comments",
        "--jq",
        `.[] | select(.user.login == "github-actions[bot]" and (.body | startswith("${MARKER}"))) | .id`,
      ],
    ]);
  });

  it("edits the first of several gate comments, whatever whitespace gh prints around the ids", () => {
    const gh = fakeGh({ "api --paginate": { stdout: "  55\n77\n" } });
    apply(merge, gh);
    expect(gh.called("api -X PATCH")).toEqual([
      ["api", "-X", "PATCH", "repos/o/r/issues/comments/55", "-f", `body=${merge.comment}`],
    ]);
    expect(gh.called("api -X POST")).toHaveLength(0);
  });

  it("turns auto-merge on last, once the label and the comment are in place", () => {
    const gh = fakeGh();
    apply(merge, gh);
    expect(gh.calls.at(-1)).toEqual(["pr", "merge", "7", "--auto", "--squash"]);
  });

  it("merges now when GitHub says the PR is already clean", () => {
    const gh = fakeGh({ "pr merge 7 --auto": { status: 1, stderr: "Pull request is in clean status" } });
    expect(apply(merge, gh)).toEqual([]);
    expect(gh.called("pr merge")).toEqual([
      ["pr", "merge", "7", "--auto", "--squash"],
      ["pr", "merge", "7", "--squash"],
    ]);
  });

  it("reports a refused auto-merge and does not merge by hand", () => {
    const gh = fakeGh({ "pr merge 7 --auto": { status: 1, stderr: "\nAuto merge is not allowed\nmore" } });
    expect(apply(merge, gh)).toEqual(["gh pr merge failed: Auto merge is not allowed"]);
    expect(gh.called("pr merge")).toHaveLength(1);
  });

  it("reports nothing when every call succeeded", () => {
    expect(apply(merge, fakeGh())).toEqual([]);
  });

  it("never turns auto-merge off", () => {
    const gh = fakeGh(AUTO_ON);
    apply(merge, gh);
    expect(gh.called("pr merge 7 --disable-auto")).toHaveLength(0);
  });
});

describe("applyDecision: a parked PR", () => {
  it("turns auto-merge off first, since a push leaves an earlier one on", () => {
    const gh = fakeGh(AUTO_ON);
    apply(park, gh);
    expect(gh.calls[1]).toEqual(["pr", "merge", "7", "--disable-auto"]);
    expect(gh.calls[0]).toEqual(["pr", "view", "7", "--json", "autoMergeRequest", "--jq", ".autoMergeRequest != null"]);
  });

  it("leaves auto-merge alone when it is not on", () => {
    const gh = fakeGh({ "pr view": { stdout: "false\n" } });
    apply(park, gh);
    expect(gh.called("pr merge")).toHaveLength(0);
  });

  it("turns auto-merge off anyway when the lookup fails, since a doubt never leaves it on", () => {
    const gh = fakeGh({ "pr view": { status: 1, stderr: "HTTP 502" } });
    apply(park, gh);
    expect(gh.called("pr merge")).toEqual([["pr", "merge", "7", "--disable-auto"]]);
  });

  it("swaps the labels the other way", () => {
    const gh = fakeGh();
    apply(park, gh);
    expect(gh.called("pr edit")).toEqual([
      ["pr", "edit", "7", "--add-label", LABEL_PARK, "--remove-label", LABEL_MERGE],
    ]);
  });

  it("reports each gh call that failed, with its first stderr line", () => {
    const gh = fakeGh({
      ...AUTO_ON,
      "pr merge 7 --disable-auto": { status: 1, stderr: "\nboom\nmore" },
      "pr edit": { status: 1, stderr: "no label" },
    });
    expect(apply(park, gh)).toEqual(["gh pr merge failed: boom", "gh pr edit failed: no label"]);
  });
});

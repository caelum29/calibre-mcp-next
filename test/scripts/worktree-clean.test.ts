// The keep rules of `pnpm worktree:clean` (#347): a worktree goes only when nobody works in it, it has
// nothing uncommitted, and its commits reached main, directly or through a squash-merged PR (#670).
import { describe, expect, it } from "vitest";
import { cleanVerdict } from "../../scripts/lib/worktree-clean.mjs";
import type { MergedPull, WorktreeCopy } from "../../scripts/lib/worktree-clean.mjs";

const SESSION = { id: "s1", pid: 4242, since: "2026-12-03T08:00:00.000Z" };

const FIRST = "1".repeat(40);
const SECOND = "2".repeat(40);
/** Added on GitHub by update-branch, so no worktree has it. */
const UPDATE_BRANCH = "f".repeat(40);
const PULL: MergedPull = { number: 353, commits: [FIRST, SECOND, UPDATE_BRANCH], truncated: false };

function onBranch(commits: readonly string[], ...pulls: readonly MergedPull[]): WorktreeCopy {
  return { ...MERGED, merge: { by: "branch", commits, pulls } };
}

/** A clean worktree whose two commits are in merged PR #353, with no session. */
const MERGED: WorktreeCopy = {
  path: "/repo/.claude/worktrees/a",
  branch: "feat/346-heredoc",
  head: SECOND,
  current: false,
  locked: false,
  dirty: false,
  liveSessions: [],
  merge: { by: "branch", commits: [SECOND, FIRST], pulls: [PULL] },
};
const UNMERGED: WorktreeCopy = { ...MERGED, merge: { by: "branch", commits: [SECOND, FIRST], pulls: [] } };

describe("cleanVerdict", () => {
  it("removes a clean worktree whose commits are in a merged PR that ends in a commit it lacks", () => {
    expect(cleanVerdict(MERGED)).toEqual({ verdict: "remove", reason: "merged in #353" });
  });

  it("removes a worktree whose commits are in the second merged PR with its branch name", () => {
    const earlier = { number: 12, commits: [UPDATE_BRANCH], truncated: false };
    expect(cleanVerdict(onBranch([SECOND, FIRST], earlier, PULL))).toEqual({
      verdict: "remove",
      reason: "merged in #353",
    });
  });

  it("removes a detached worktree at a merged PR's head", () => {
    expect(cleanVerdict({ ...MERGED, branch: undefined, merge: { by: "head", pull: 353 } })).toEqual({
      verdict: "remove",
      reason: "merged in #353",
    });
  });

  it("removes a detached worktree whose HEAD is on origin/main", () => {
    expect(cleanVerdict({ ...UNMERGED, branch: undefined, merge: { by: "main" } })).toEqual({
      verdict: "remove",
      reason: "on origin/main",
    });
  });

  it.each<[string, WorktreeCopy, string]>([
    ["the worktree the command runs in", { ...MERGED, current: true }, "this command runs in it"],
    ["a locked one", { ...MERGED, locked: true }, "locked"],
    ["one it cannot read", { ...MERGED, unreadable: "not a git dir" }, "could not read it: not a git dir"],
    ["a dirty one", { ...MERGED, dirty: true }, "modified or untracked files"],
    ["one with a live session", { ...MERGED, liveSessions: [SESSION] }, "live session (pid 4242)"],
    [
      "one with two live sessions",
      { ...MERGED, liveSessions: [SESSION, { ...SESSION, pid: 4343 }] },
      "live session (pid 4242, 4343)",
    ],
    ["one whose branch has no merged PR", UNMERGED, "no merged PR for this branch"],
    [
      "one with a commit added after the merge",
      onBranch(["3".repeat(40), SECOND, FIRST], PULL),
      "has a commit that is not in merged PR #353",
    ],
    [
      "one on a reused branch name",
      onBranch(["3".repeat(40)], PULL, { ...PULL, number: 12 }),
      "has a commit that is not in merged PR #353, #12",
    ],
    [
      "one whose merged PR has more than 100 commits",
      onBranch([SECOND, FIRST], { ...PULL, truncated: true }),
      "merged PR #353 has more than 100 commits, and only 100 are read",
    ],
    [
      "a detached one that is not a merged PR's head",
      { ...MERGED, branch: undefined, merge: { by: "head", pull: undefined } },
      "HEAD is detached, not on origin/main and not the head of a merged PR",
    ],
    [
      "one whose PR lookup failed",
      { ...MERGED, merge: { by: "github-failed", reason: "error connecting to api.github.com" } },
      "could not ask GitHub: error connecting to api.github.com",
    ],
    [
      "one whose commits git cannot list",
      { ...MERGED, merge: { by: "git-failed", reason: "bad revision" } },
      "could not list its commits: bad revision",
    ],
  ])("keeps %s", (_label, copy, reason) => {
    expect(cleanVerdict(copy)).toEqual({ verdict: "keep", reason });
  });

  it("gives the first reason that applies", () => {
    const all = { ...UNMERGED, current: true, locked: true, dirty: true, liveSessions: [SESSION] };
    expect([
      cleanVerdict(all).reason,
      cleanVerdict({ ...all, current: false }).reason,
      cleanVerdict({ ...all, current: false, locked: false }).reason,
      cleanVerdict({ ...all, current: false, locked: false, dirty: false }).reason,
    ]).toEqual(["this command runs in it", "locked", "modified or untracked files", "live session (pid 4242)"]);
  });
});

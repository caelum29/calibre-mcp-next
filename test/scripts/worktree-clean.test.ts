// The keep rules of `pnpm worktree:clean` (#347): a worktree goes only when nobody works in it, it has
// nothing uncommitted, and its HEAD reached main, directly or as the head of a squash-merged PR.
import { describe, expect, it } from "vitest";
import { cleanVerdict } from "../../scripts/lib/worktree-clean.mjs";
import type { WorktreeCopy } from "../../scripts/lib/worktree-clean.mjs";

const SESSION = { id: "s1", pid: 4242, since: "2026-12-03T08:00:00.000Z" };

/** A clean worktree at the head of merged PR #353, with no session. */
const MERGED: WorktreeCopy = {
  path: "/repo/.claude/worktrees/a",
  branch: "feat/346-heredoc",
  head: "6331a0c1cb3f03abf11ac5f58d22a55782d45f60",
  current: false,
  locked: false,
  dirty: false,
  liveSessions: [],
  onMain: false,
  mergedPr: 353,
};
const UNMERGED: WorktreeCopy = { ...MERGED, mergedPr: undefined };

describe("cleanVerdict", () => {
  it("removes a clean worktree at a merged PR's head", () => {
    expect(cleanVerdict(MERGED)).toEqual({ verdict: "remove", reason: "merged in #353" });
  });

  it("removes a detached worktree whose HEAD is on origin/main", () => {
    expect(cleanVerdict({ ...UNMERGED, branch: undefined, onMain: true })).toEqual({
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
    ["one with unmerged commits", UNMERGED, "HEAD is not on origin/main and not the head of a merged PR"],
    [
      "one whose PR lookup failed",
      { ...UNMERGED, lookupFailed: "error connecting to api.github.com" },
      "could not ask GitHub: error connecting to api.github.com",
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

// `pnpm desktop --after-merge` (#879): the command line and when it skips the build. It skips for an
// unfinished session in another worktree, for a build under a hand check, and when it cannot tell.
import { describe, expect, it } from "vitest";
import { desktopRef, skipReason } from "../../scripts/lib/desktop-build.mjs";
import type { MainCheckoutHead, OtherWorktree } from "../../scripts/lib/desktop-build.mjs";
import { liveSessions } from "../../scripts/lib/worktree-lock.mjs";

const SESSION = { id: "s1", pid: 4242, since: "2026-12-29T08:00:00.000Z" };
const HEAD = "7b4a55db4b04083ce2fc31b4d20555a598973e75";
const COMMIT = "1".repeat(40);
const PULL = { number: 353, commits: [COMMIT], truncated: false };
const OFFLINE = "error connecting to api.github.com";

const ON_MAIN: MainCheckoutHead = { sha: HEAD, evidence: { by: "main" } };
/** A live session whose one commit is in squash-merged PR #353. */
const FINISHED: OtherWorktree = {
  name: ".claude/worktrees/a",
  branch: "feat/577-name-filter",
  current: false,
  dirty: false,
  liveSessions: [SESSION],
  merge: { by: "branch", commits: [COMMIT], pulls: [PULL] },
};
const UNMERGED: OtherWorktree = { ...FINISHED, merge: { by: "branch", commits: [COMMIT], pulls: [] } };
const SKIPPED = "pnpm desktop: skipped: ";
const NAMED = `${SKIPPED}.claude/worktrees/a (feat/577-name-filter) has a live session and `;

describe("desktopRef with --after-merge", () => {
  it("builds origin/main after a merge", () => {
    expect(desktopRef(["--after-merge"])).toEqual({ ref: "origin/main", afterMerge: true });
  });

  it.each([
    ["a ref after it", ["--after-merge", "extra"]],
    ["a ref before it", ["extra", "--after-merge"]],
    ["itself twice", ["--after-merge", "--after-merge"]],
  ])("refuses %s with the usage line", (_label, argv) => {
    expect(desktopRef(argv)).toEqual({ usage: "usage: pnpm desktop [<ref>]" });
  });
});

describe("skipReason for another worktree", () => {
  it.each<[string, OtherWorktree]>([
    ["whose live session's commits were squash-merged", FINISHED],
    ["whose live session's HEAD is on origin/main", { ...FINISHED, merge: { by: "main" } }],
    ["that the command runs in", { ...UNMERGED, current: true, dirty: true }],
    [
      "whose session's process is dead",
      {
        ...UNMERGED,
        dirty: true,
        liveSessions: liveSessions(JSON.stringify({ sessions: [SESSION] }), () => false),
      },
    ],
  ])("builds past one %s", (_label, worktree) => {
    expect(skipReason([worktree], ON_MAIN)).toBeUndefined();
  });

  it.each<[string, OtherWorktree, string]>([
    ["uncommitted or untracked files", { ...FINISHED, dirty: true }, `${NAMED}uncommitted or untracked files`],
    ["a branch with no merged PR", UNMERGED, `${NAMED}commits not shown to be on main (no merged PR for this branch)`],
    [
      "a commit added after the merge",
      { ...FINISHED, merge: { by: "branch", commits: ["3".repeat(40), COMMIT], pulls: [PULL] } },
      `${NAMED}commits not shown to be on main (has a commit that is not in merged PR #353)`,
    ],
    [
      "commits GitHub cannot be asked about",
      { ...FINISHED, merge: { by: "github-failed", reason: OFFLINE } },
      `${NAMED}commits not shown to be on main (could not ask GitHub: ${OFFLINE})`,
    ],
    [
      "a detached HEAD of no merged PR",
      { ...FINISHED, branch: undefined, merge: { by: "head", pull: undefined } },
      `${SKIPPED}.claude/worktrees/a (detached) has a live session and commits not shown to be on main (HEAD is detached, not on origin/main and not the head of a merged PR)`,
    ],
    [
      "a folder or lock that cannot be read",
      { ...FINISHED, liveSessions: [], unreadable: "not a git dir" },
      `${SKIPPED}could not read .claude/worktrees/a (feat/577-name-filter): not a git dir`,
    ],
  ])("skips for %s", (_label, worktree, line) => {
    expect(skipReason([FINISHED, worktree], ON_MAIN)).toBe(line);
  });
});

describe("skipReason for the main checkout", () => {
  const holds = `${SKIPPED}the main checkout holds 7b4a55d, which is not on origin/main`;
  const pulls = (...found: { merged_at: string | null }[]): MainCheckoutHead => ({
    sha: HEAD,
    evidence: { by: "pulls", pulls: found },
  });

  it("builds past a commit of a merged PR", () => {
    expect(skipReason([], pulls({ merged_at: null }, { merged_at: "2026-12-29T09:00:00Z" }))).toBeUndefined();
  });

  it.each<[string, MainCheckoutHead, string]>([
    ["a commit of an open PR", pulls({ merged_at: null }), `${holds} and in no merged PR: a build under a hand check`],
    ["a commit of no PR", pulls(), `${holds} and in no merged PR: a build under a hand check`],
    [
      "a commit GitHub cannot be asked about",
      { sha: HEAD, evidence: { by: "github-failed", reason: OFFLINE } },
      `${holds}, and GitHub could not be asked: ${OFFLINE}`,
    ],
    [
      "a HEAD that cannot be read",
      { unreadable: "bad object HEAD" },
      `${SKIPPED}could not read the main checkout: bad object HEAD`,
    ],
  ])("skips for %s", (_label, main, line) => {
    expect(skipReason([], main)).toBe(line);
  });
});

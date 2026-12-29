// `pnpm desktop --after-merge` runs for real from a worktree of a throwaway repository, with stand-ins
// for `gh` and `pnpm` (#879): what it reads from git, the session locks and GitHub, and what it moves.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { copyFromRepo, env, git, read, script, tempDir, write } from "../hooks/temp-repo.js";

// answers `gh api <path>` with FAKE_PULLS[<path>], `[]` for a path it has no answer for
const FAKE_GH = String.raw`#!/usr/bin/env node
process.stdout.write(JSON.stringify(JSON.parse(process.env.FAKE_PULLS)[process.argv[3] ?? ""] ?? []));
`;
const FAKE_PNPM = `#!/bin/sh
echo "$*" >> "$FAKE_PNPM_LOG"
`;

/**
 * A main checkout one commit behind origin/main, the worktree the command runs in, which holds a live
 * session and an uncommitted file of its own, and another clean worktree with one commit and a session.
 */
function repository() {
  const root = tempDir();
  const main = join(root, "main");
  const copy = (name: string) => join(main, ".claude/worktrees", name);
  git(root, "init", "-q", "--bare", "-b", "main", "origin.git");
  git(root, "init", "-q", "-b", "main", "main");
  write(main, ".gitignore", ".claude/worktrees/\n");
  copyFromRepo(main, "scripts/desktop.mjs", "scripts/lib");
  git(main, "add", "-A");
  git(main, "commit", "-q", "-m", "chore: start");
  const start = git(main, "rev-parse", "HEAD").trim();
  git(main, "commit", "-q", "--allow-empty", "-m", "feat: merged meanwhile");
  const merged = git(main, "rev-parse", "HEAD").trim();
  git(main, "remote", "add", "origin", join(root, "origin.git"));
  git(main, "push", "-q", "-u", "origin", "main");
  git(main, "switch", "-q", "--detach", start);
  for (const name of ["ticket", "other"]) {
    git(main, "worktree", "add", "-q", "-b", `feat/${name}`, copy(name));
    const gitDir = git(copy(name), "rev-parse", "--absolute-git-dir").trim();
    const session = { id: name, pid: process.pid, since: "2026-12-29T08:00:00.000Z" };
    write(gitDir, "claude-sessions.json", JSON.stringify({ sessions: [session] }));
  }
  write(copy("ticket"), "notes.md", "not committed\n");
  write(copy("other"), "work.txt", "work\n");
  git(copy("other"), "add", "-A");
  git(copy("other"), "commit", "-q", "-m", "feat: other");
  script(root, "bin/gh", FAKE_GH);
  script(root, "bin/pnpm", FAKE_PNPM);
  const head = git(copy("other"), "rev-parse", "HEAD").trim();
  const squashMerged = {
    [`repos/{owner}/{repo}/pulls?head={owner}:feat%2Fother&state=all&per_page=100`]: [
      { number: 353, merged_at: "2026-12-29T09:00:00Z", head: { sha: head } },
    ],
    "repos/{owner}/{repo}/pulls/353/commits?per_page=100": [{ sha: head }],
  };
  return { root, main, copy, start, merged, squashMerged };
}

function afterMerge(repo: ReturnType<typeof repository>, pulls: unknown = repo.squashMerged) {
  const run = spawnSync("node", [join(repo.copy("ticket"), "scripts/desktop.mjs"), "--after-merge"], {
    cwd: repo.copy("ticket"),
    encoding: "utf8",
    env: {
      ...env,
      PATH: `${join(repo.root, "bin")}:${env["PATH"] ?? ""}`,
      FAKE_PULLS: JSON.stringify(pulls),
      FAKE_PNPM_LOG: join(repo.root, "pnpm.log"),
    },
  });
  return {
    status: run.status,
    stdout: run.stdout,
    head: git(repo.main, "rev-parse", "HEAD").trim(),
    built: existsSync(join(repo.root, "pnpm.log")),
  };
}

describe("pnpm desktop --after-merge", () => {
  it("skips for an unfinished session and leaves the main checkout where it was", () => {
    const repo = repository();
    write(repo.copy("other"), "notes.md", "not committed\n");
    expect(afterMerge(repo)).toEqual({
      status: 0,
      stdout:
        "pnpm desktop: skipped: .claude/worktrees/other (feat/other) has a live session and uncommitted or untracked files\n",
      head: repo.start,
      built: false,
    });
  });

  it("skips while the main checkout holds a commit of no merged PR", () => {
    const repo = repository();
    git(repo.main, "commit", "-q", "--allow-empty", "-m", "feat: under a hand check");
    const checked = git(repo.main, "rev-parse", "HEAD").trim();
    expect(afterMerge(repo)).toEqual({
      status: 0,
      stdout: `pnpm desktop: skipped: the main checkout holds ${checked.slice(0, 7)}, which is not on origin/main and in no merged PR: a build under a hand check\n`,
      head: checked,
      built: false,
    });
  });

  it("builds origin/main past a live session whose PR was squash-merged", () => {
    const repo = repository();
    const result = afterMerge(repo);
    expect([result.status, result.head]).toEqual([0, repo.merged]);
    expect(result.stdout).toContain(`(origin/main) in ${repo.main}.`);
    expect(read(repo.root, "pnpm.log")).toBe("install --frozen-lockfile\nbuild\n");
  });

  it("builds past a session in the main checkout, whose commit the hand-check rule alone judges", () => {
    const repo = repository();
    const first = git(repo.copy("other"), "rev-parse", "HEAD").trim();
    git(repo.copy("other"), "commit", "-q", "--allow-empty", "-m", "fix: after the hand check");
    const head = git(repo.copy("other"), "rev-parse", "HEAD").trim();
    const pull = { number: 353, merged_at: "2026-12-29T09:00:00Z", head: { sha: head } };
    git(repo.main, "switch", "-q", "--detach", first);
    const session = { id: "main", pid: process.pid, since: "2026-12-29T08:00:00.000Z" };
    write(repo.main, ".git/claude-sessions.json", JSON.stringify({ sessions: [session] }));
    const result = afterMerge(repo, {
      ...repo.squashMerged,
      "repos/{owner}/{repo}/pulls/353/commits?per_page=100": [{ sha: first }, { sha: head }],
      [`repos/{owner}/{repo}/commits/${first}/pulls`]: [pull],
    });
    expect([result.status, result.head]).toEqual([0, repo.merged]);
  });

  it("skips when a session lock is not JSON, as it may hide a live session", () => {
    const repo = repository();
    const gitDir = git(repo.copy("other"), "rev-parse", "--absolute-git-dir").trim();
    write(gitDir, "claude-sessions.json", "{");
    const result = afterMerge(repo);
    expect([result.status, result.head, result.built]).toEqual([0, repo.start, false]);
    expect(result.stdout).toContain("pnpm desktop: skipped: could not read .claude/worktrees/other (feat/other): ");
  });

  it("skips when origin cannot be fetched, as origin/main may be old", () => {
    const repo = repository();
    git(repo.main, "remote", "set-url", "origin", join(repo.root, "gone.git"));
    const result = afterMerge(repo);
    expect([result.status, result.head, result.built]).toEqual([0, repo.start, false]);
    expect(result.stdout).toContain("pnpm desktop: skipped: git fetch origin failed: ");
  });
});

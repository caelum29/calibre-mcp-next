// The SessionStart hook must run the setup script in a checkout with stale dependencies, not only in
// one without node_modules (#78). The temp checkout's setup script is a stand-in that leaves a marker.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { checkout, write } from "../scripts/checkout.js";
import { git } from "./temp-repo.js";

const HOOK = join(import.meta.dirname, "../../.claude/hooks/session-start.mjs");

function runHook(root: string) {
  execFileSync("git", ["init", "-q", root]);
  write(
    root,
    "scripts/worktree-setup.mjs",
    'import { writeFileSync } from "node:fs";\nwriteFileSync("ran-setup", "");\n',
  );
  const run = spawnSync("node", [HOOK], {
    input: JSON.stringify({ cwd: root }),
    env: { ...process.env, CLAUDE_PROJECT_DIR: root },
    encoding: "utf8",
  });
  return { status: run.status, ranSetup: existsSync(join(root, "ran-setup")) };
}

describe("session-start hook", () => {
  it("runs setup when node_modules is missing", () => {
    expect(runHook(checkout("lock\n"))).toEqual({ status: 0, ranSetup: true });
  });

  it("runs setup when node_modules is older than the lockfile", () => {
    expect(runHook(checkout("new\n", "old\n"))).toEqual({ status: 0, ranSetup: true });
  });

  it("runs setup when node_modules has no installed lockfile", () => {
    const root = checkout("lock\n");
    mkdirSync(join(root, "node_modules"));
    expect(runHook(root)).toEqual({ status: 0, ranSetup: true });
  });

  it("leaves a checkout with current dependencies alone", () => {
    expect(runHook(checkout("same\n", "same\n"))).toEqual({ status: 0, ranSetup: false });
  });
});

// #264: a second session started in a worktree where another one was waiting and acted on its
// files. The lock in the worktree's git dir lists every live session; a newcomer is warned. #331: a
// new session gets a worktree of its own, so the warning no longer sends it to Artem for a free one.
const OTHER_SINCE = "2026-11-30T16:00:00.000Z";
const WARNING = `This worktree is in use by session other since ${OTHER_SINCE}: do not switch its branch or edit its files; tell Artem, a new session gets a worktree of its own.`;

/** The lock file in the git dir of the checkout at `root`: its own, also for a linked worktree. */
function lockFile(root: string): string {
  return join(git(root, "rev-parse", "--absolute-git-dir").trim(), "claude-sessions.json");
}

const LOCK_FILE = z.object({ sessions: z.array(z.object({ id: z.string(), pid: z.number() })) });

function lockOf(root: string) {
  return LOCK_FILE.parse(JSON.parse(readFileSync(lockFile(root), "utf8")));
}

/** A pid no process has: a child that already exited. */
function deadPid(): number {
  return spawnSync("node", ["-e", ""]).pid ?? 0;
}

function startSession(root: string, lock?: string) {
  if (lock !== undefined) writeFileSync(lockFile(root), lock);
  const run = spawnSync("node", [HOOK], {
    input: JSON.stringify({ cwd: root, session_id: "me", hook_event_name: "SessionStart", source: "startup" }),
    env: { ...process.env, CLAUDE_PROJECT_DIR: root },
    encoding: "utf8",
  });
  return { status: run.status, stdout: run.stdout, ids: lockOf(root).sessions.map((entry) => entry.id) };
}

/** A main checkout with current dependencies and one commit, so only the hook's warnings have work to do. */
function mainCheckout(): string {
  const main = checkout("same\n", "same\n");
  execFileSync("git", ["init", "-q", main]);
  git(main, "commit", "-q", "--allow-empty", "-m", "start");
  return main;
}

/** A Claude Code worktree under the main checkout's .claude/worktrees/, with current dependencies. */
function worktree(main = mainCheckout()): string {
  const root = join(main, ".claude/worktrees/x");
  git(main, "worktree", "add", "-q", "--detach", root);
  write(root, "pnpm-lock.yaml", "same\n");
  write(root, "node_modules/.pnpm/lock.yaml", "same\n");
  return root;
}

const otherLock = (pid: number) => JSON.stringify({ sessions: [{ id: "other", pid, since: OTHER_SINCE }] });

describe("session-start hook: the worktree lock (#264)", () => {
  it("warns a session that starts where another live session works, and lists both", () => {
    const result = startSession(worktree(), otherLock(process.pid));
    expect(result).toEqual({ status: 0, stdout: expect.stringContaining(WARNING), ids: ["other", "me"] });
  });

  it("drops a dead session silently", () => {
    expect(startSession(worktree(), otherLock(deadPid()))).toEqual({ status: 0, stdout: "", ids: ["me"] });
  });

  it.each([
    ["no lock file", undefined],
    ["a malformed lock file", "{not json"],
  ])("writes a lock with this session alone over %s", (_label, lock) => {
    expect(startSession(worktree(), lock)).toEqual({ status: 0, stdout: "", ids: ["me"] });
  });

  it("stores the pid of a live process for this session", () => {
    const root = worktree();
    startSession(root);
    const [entry] = lockOf(root).sessions;
    expect(() => process.kill(entry?.pid ?? 0, 0)).not.toThrow();
  });

  it("still runs setup when node_modules is missing", () => {
    const root = checkout("lock\n");
    execFileSync("git", ["init", "-q", root]);
    write(
      root,
      "scripts/worktree-setup.mjs",
      'import { writeFileSync } from "node:fs";\nwriteFileSync("ran-setup", "");\n',
    );
    expect([startSession(root, otherLock(process.pid)).ids, existsSync(join(root, "ran-setup"))]).toEqual([
      ["other", "me"],
      true,
    ]);
  });

  // review of #264: a lock that cannot be written must not stop the install step
  it("still runs setup when the lock cannot be written, with a note on stderr", () => {
    const root = checkout("lock\n");
    execFileSync("git", ["init", "-q", root]);
    mkdirSync(lockFile(root));
    write(
      root,
      "scripts/worktree-setup.mjs",
      'import { writeFileSync } from "node:fs";\nwriteFileSync("ran-setup", "");\n',
    );
    const run = spawnSync("node", [HOOK], {
      input: JSON.stringify({ cwd: root, session_id: "me" }),
      env: { ...process.env, CLAUDE_PROJECT_DIR: root },
      encoding: "utf8",
    });
    expect([run.status, run.stderr, existsSync(join(root, "ran-setup"))]).toEqual([
      0,
      expect.stringContaining("claude-sessions.json"),
      true,
    ]);
  });
});

// #313: Claude Desktop runs the main checkout's dist/main.js, and every session starts in the main
// folder before it gets a worktree of its own: a session that works there changes Desktop's build.
const MAIN_WARNING = "This folder is Claude Desktop's build; work in a worktree.";

/** `count` commits on top of the main checkout's HEAD, stored as the last fetched origin/main. */
function originAhead(main: string, count: number): void {
  let tip = git(main, "rev-parse", "HEAD").trim();
  for (let n = 1; n <= count; n += 1) {
    tip = git(main, "commit-tree", "-p", tip, "-m", `feat: ${n}`, `${tip}^{tree}`).trim();
  }
  git(main, "update-ref", "refs/remotes/origin/main", tip);
}

describe("session-start hook: the main checkout (#313)", () => {
  it("warns a session that works in the main checkout itself", () => {
    expect(startSession(mainCheckout()).stdout).toBe(`${MAIN_WARNING}\n`);
  });

  it("does not warn a session in a worktree under .claude/worktrees/", () => {
    expect(startSession(worktree()).stdout).toBe("");
  });

  // retro 19: the main checkout sat 13 commits behind origin/main, so a merged hook fix never ran
  it("warns a session whose main checkout is behind origin/main, with the count and its sha", () => {
    const main = mainCheckout();
    originAhead(main, 2);
    const sha = git(main, "rev-parse", "--short", "HEAD").trim();
    expect(startSession(worktree(main)).stdout).toBe(
      `main checkout is 2 commits behind origin/main; hooks and skills run from ${sha}: ask Artem to run \`pnpm desktop\`\n`,
    );
  });

  it("does not warn when the main checkout is at origin/main", () => {
    const main = mainCheckout();
    originAhead(main, 0);
    expect(startSession(worktree(main)).stdout).toBe("");
  });
});

const SKILLS_ADVICE =
  "Read each from your worktree's .claude/skills/<name>/ with the Read tool, once the worktree is on a fresh origin/main, not the copy the Skill tool loads; do not use a removed one.";

/** Commits `skills` (name to SKILL.md text, undefined removes it) on HEAD and returns the commit. */
function commitSkills(main: string, skills: Record<string, string | undefined>): string {
  for (const [name, text] of Object.entries(skills)) {
    if (text === undefined) git(main, "rm", "-qr", `.claude/skills/${name}`);
    else write(main, `.claude/skills/${name}/SKILL.md`, text);
  }
  git(main, "add", "-A", ".claude/skills");
  git(main, "commit", "-q", "-m", "skills");
  return git(main, "rev-parse", "HEAD").trim();
}

// #833: a Mac session loads skills from the main checkout, so it must hear which of them are old
describe("session-start hook: stale skills (#833)", () => {
  it("names each skill that differs from origin/main and no unchanged one", () => {
    const main = mainCheckout();
    const head = commitSkills(main, { gone: "a\n", same: "a\n", tdd: "a\n" });
    const origin = commitSkills(main, { gone: undefined, fresh: "a\n", tdd: "b\n" });
    git(main, "update-ref", "refs/remotes/origin/main", origin);
    git(main, "reset", "-q", "--hard", head);
    const sha = git(main, "rev-parse", "--short", "HEAD").trim();
    expect(startSession(worktree(main)).stdout).toBe(
      `main checkout is 1 commit behind origin/main; hooks and skills run from ${sha}: ask Artem to run \`pnpm desktop\`\n` +
        `skills in the main checkout differ from origin/main: fresh (added), gone (removed), tdd (changed). ${SKILLS_ADVICE}\n`,
    );
  });

  it("says nothing about skills when a behind checkout has the same ones", () => {
    const main = mainCheckout();
    commitSkills(main, { tdd: "a\n" });
    originAhead(main, 1);
    expect(startSession(worktree(main)).stdout).not.toContain("skills in the main checkout");
  });

  // `pnpm desktop origin/<branch>`: the checkout is ahead of origin/main, not behind it
  it("names a differing skill in a checkout that is not behind", () => {
    const main = mainCheckout();
    git(main, "update-ref", "refs/remotes/origin/main", commitSkills(main, { tdd: "a\n" }));
    commitSkills(main, { tdd: "b\n" });
    expect(startSession(worktree(main)).stdout).toBe(
      `skills in the main checkout differ from origin/main: tdd (changed). ${SKILLS_ADVICE}\n`,
    );
  });
});

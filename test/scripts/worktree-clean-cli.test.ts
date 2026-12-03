// `pnpm worktree:clean` runs for real in a throwaway repository with worktrees and a stand-in `gh` (#347).
// Only a person at a terminal removes worktrees: the prompt is tested through a pseudo-terminal (python3).
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { copyFromRepo, env, git, script, tempDir, write } from "../hooks/temp-repo.js";

const PYTHON = spawnSync("python3", ["--version"]).status === 0;
const PTY = "import os,pty,sys; sys.exit(os.waitstatus_to_exitcode(pty.spawn(sys.argv[1:])))";

// answers `gh api repos/{owner}/{repo}/commits/<sha>/pulls` with FAKE_PULLS[<sha>]
const FAKE_GH = String.raw`#!/usr/bin/env node
const sha = /\/commits\/([0-9a-f]+)\/pulls$/.exec(process.argv[3] ?? "")?.[1];
if (process.env.FAKE_GH === "fail") {
  process.stderr.write("error connecting to api.github.com\n");
  process.exitCode = 1;
} else process.stdout.write(JSON.stringify(JSON.parse(process.env.FAKE_PULLS)[sha] ?? []));
`;

/** A main checkout with an origin and five worktrees: four under .claude/worktrees/, one outside it. */
function repository() {
  const root = tempDir();
  const main = join(root, "main");
  const copy = (name: string) => join(main, ".claude/worktrees", name);
  git(root, "init", "-q", "--bare", "-b", "main", "origin.git");
  git(root, "init", "-q", "-b", "main", "main");
  write(main, ".gitignore", "node_modules/\n.claude/worktrees/\n");
  copyFromRepo(main, "scripts/worktree-clean.mjs", "scripts/lib");
  git(main, "add", "-A");
  git(main, "commit", "-q", "-m", "chore: start");
  git(main, "remote", "add", "origin", join(root, "origin.git"));
  git(main, "push", "-q", "-u", "origin", "main");
  for (const name of ["merged", "unmerged"]) {
    git(main, "worktree", "add", "-q", "-b", `feat/${name}`, copy(name));
    write(copy(name), "work.txt", `${name}\n`);
    git(copy(name), "add", "-A");
    git(copy(name), "commit", "-q", "-m", `feat: ${name}`);
  }
  for (const path of [copy("dirty"), copy("live"), join(root, "outside")]) {
    git(main, "worktree", "add", "-q", "--detach", path, "main");
  }
  // ignored files do not make a worktree dirty, and go with it
  write(copy("merged"), "node_modules/a/index.js", "");
  write(copy("dirty"), "notes.md", "not committed\n");
  const gitDir = git(copy("live"), "rev-parse", "--absolute-git-dir").trim();
  const session = { id: "s1", pid: process.pid, since: "2026-12-03T08:00:00.000Z" };
  write(gitDir, "claude-sessions.json", JSON.stringify({ sessions: [session] }));
  script(root, "bin/gh", FAKE_GH);
  const head = git(copy("merged"), "rev-parse", "HEAD").trim();
  const pulls = { [head]: [{ number: 353, merged_at: "2026-12-03T01:00:00Z", head: { sha: head } }] };
  return { root, main, copy, head, pulls };
}
type Repository = ReturnType<typeof repository>;

interface Run {
  args?: string[];
  cwd?: string;
  input?: string;
  terminal?: boolean;
  gh?: "answer" | "fail";
  pulls?: unknown;
}

function clean(repo: Repository, { args = [], cwd = repo.main, input = "", terminal = false, gh, pulls }: Run = {}) {
  const command = ["node", join(repo.main, "scripts/worktree-clean.mjs"), ...args];
  const [file = "", ...rest] = terminal ? ["python3", "-c", PTY, ...command] : command;
  const run = spawnSync(file, rest, {
    cwd,
    input,
    encoding: "utf8",
    env: {
      ...env,
      PATH: `${join(repo.root, "bin")}:${env["PATH"] ?? ""}`,
      FAKE_GH: gh ?? "answer",
      FAKE_PULLS: JSON.stringify(pulls ?? repo.pulls),
    },
  });
  const stdout = run.stdout.replaceAll("\r", "");
  return { status: run.status, stdout, stderr: run.stderr, rows: rows(stdout) };
}

/** The table's lines by worktree name: branch, HEAD, verdict, reason. */
function rows(stdout: string) {
  const cells = stdout
    .split("\n")
    .filter((line) => line.startsWith(".claude/worktrees/"))
    .map((line) => line.trim().split(/ {2,}/));
  return Object.fromEntries(cells.map(([path = "", ...rest]) => [path.replace(".claude/worktrees/", ""), rest]));
}

/** The worktrees git still lists, by folder name, and whether the merged copy's folder is there. */
function left(repo: Repository) {
  const listed = git(repo.main, "worktree", "list", "--porcelain").matchAll(/^worktree .*\/([^/\n]+)$/gm);
  const names = [...listed].map(([, name = ""]) => name).sort((a, b) => a.localeCompare(b));
  return { listed: names, mergedFolder: existsSync(repo.copy("merged")) };
}
const ALL = { listed: ["dirty", "live", "main", "merged", "outside", "unmerged"], mergedFolder: true };

describe("pnpm worktree:clean", () => {
  it("--dry-run prints each worktree's verdict and removes nothing", () => {
    const repo = repository();
    const result = clean(repo, { args: ["--dry-run"] });
    const start = git(repo.main, "rev-parse", "--short", "main").trim();
    const unmerged = git(repo.copy("unmerged"), "rev-parse", "--short", "HEAD").trim();
    expect(result.status).toBe(0);
    expect(result.rows).toEqual({
      merged: ["feat/merged", repo.head.slice(0, 7), "remove", "merged in #353"],
      unmerged: ["feat/unmerged", unmerged, "keep", "HEAD is not on origin/main and not the head of a merged PR"],
      dirty: ["detached", start, "keep", "modified or untracked files"],
      live: ["detached", start, "keep", `live session (pid ${process.pid})`],
    });
    expect(result.stdout).toContain("Dry run: nothing removed.");
    expect(left(repo)).toEqual(ALL);
  });

  it("without a terminal runs as a dry run, says why and ignores a piped yes", () => {
    const repo = repository();
    const result = clean(repo, { input: "y\n" });
    expect([result.status, result.rows["merged"]?.[2]]).toEqual([0, "remove"]);
    expect(result.stdout).toContain("stdin is not a terminal, so this was a dry run: nothing removed.");
    expect(left(repo)).toEqual(ALL);
  });

  it("keeps the worktree it runs in", () => {
    const repo = repository();
    const result = clean(repo, { cwd: repo.copy("merged") });
    expect(result.rows["merged"]?.slice(2)).toEqual(["keep", "this command runs in it"]);
  });

  it("keeps a locked worktree", () => {
    const repo = repository();
    git(repo.main, "worktree", "lock", repo.copy("merged"));
    expect(clean(repo).rows["merged"]?.slice(2)).toEqual(["keep", "locked"]);
  });

  it.each([
    ["a closed PR that never merged", { merged_at: null }],
    ["a merged PR with a later head", { head: { sha: "0".repeat(40) } }],
  ])("keeps a worktree whose HEAD belongs to %s", (_label, change) => {
    const repo = repository();
    const pulls = { [repo.head]: [{ ...repo.pulls[repo.head]?.[0], ...change }] };
    expect(clean(repo, { pulls }).rows["merged"]?.[2]).toBe("keep");
  });

  it("offline, says the fetch failed and keeps what only GitHub could call merged", () => {
    const repo = repository();
    git(repo.main, "remote", "set-url", "origin", join(repo.root, "gone.git"));
    git(repo.main, "worktree", "add", "-q", "--detach", repo.copy("on-main"), "main");
    const result = clean(repo, { gh: "fail" });
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("git fetch origin main failed, so this uses the origin/main already here: ");
    expect(result.rows["merged"]?.slice(2)).toEqual([
      "keep",
      "could not ask GitHub: error connecting to api.github.com",
    ]);
    expect(result.rows["on-main"]?.slice(2)).toEqual(["remove", "on origin/main"]);
  });

  it("exits 2 with the usage for an unknown option", () => {
    const result = clean(repository(), { args: ["--force"] });
    expect([result.status, result.stderr.trim()]).toEqual([2, "usage: pnpm worktree:clean [--dry-run]"]);
  });

  it("exits 2 outside its own repository", () => {
    const repo = repository();
    const other = tempDir();
    git(other, "init", "-q");
    const results = [clean(repo, { cwd: other }), clean(repo, { cwd: repo.root })];
    expect(results.map(({ status, stdout }) => [status, stdout])).toEqual([
      [2, ""],
      [2, ""],
    ]);
  });
});

describe.skipIf(!PYTHON)("pnpm worktree:clean at a terminal (needs python3)", () => {
  it("removes the merged clean worktree after y and leaves the rest, the branch and the main checkout", () => {
    const repo = repository();
    const before = git(repo.main, "rev-parse", "HEAD");
    const result = clean(repo, { terminal: true, input: "y\n" });
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("Remove 1 worktree? [y/N]");
    expect(left(repo)).toEqual({
      listed: ["dirty", "live", "main", "outside", "unmerged"],
      mergedFolder: false,
    });
    expect(git(repo.main, "branch", "--list", "feat/merged").trim()).toBe("feat/merged");
    expect([git(repo.main, "rev-parse", "HEAD"), git(repo.main, "status", "--porcelain")]).toEqual([before, ""]);
  });

  it.each(["n\n", "\n", "yes please\n"])("removes nothing for the answer %j", (input) => {
    const repo = repository();
    const result = clean(repo, { terminal: true, input });
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("Nothing removed.");
    expect(left(repo)).toEqual(ALL);
  });

  it("--dry-run removes nothing, even with a yes", () => {
    const repo = repository();
    const result = clean(repo, { terminal: true, input: "y\n", args: ["--dry-run"] });
    expect(result.stdout).toContain("Dry run: nothing removed.");
    expect(left(repo)).toEqual(ALL);
  });

  it("reports a removal git refuses, goes on with the rest and exits 1", () => {
    const repo = repository();
    git(repo.main, "worktree", "add", "-q", "--detach", repo.copy("a-submodule"), "main");
    const gitDir = git(repo.copy("a-submodule"), "rev-parse", "--absolute-git-dir").trim();
    // git never removes a worktree that holds submodules without --force
    mkdirSync(join(gitDir, "modules/x"), { recursive: true });
    const result = clean(repo, { terminal: true, input: "yes\n" });
    expect(result.status).toBe(1);
    expect(result.stdout).toContain("Remove 2 worktrees? [y/N]");
    expect(result.stdout).toMatch(/^not removed: \.claude\/worktrees\/a-submodule: fatal: .*submodules/m);
    expect(left(repo)).toEqual({
      listed: ["a-submodule", "dirty", "live", "main", "outside", "unmerged"],
      mergedFolder: false,
    });
  });
});

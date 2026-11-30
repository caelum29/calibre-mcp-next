// The pre-commit hook checks the worktree the commit runs in, whichever checkout's .githooks git
// starts (#122): Claude Code's worktree creation writes the main checkout's absolute .githooks into
// core.hooksPath, in the shared config or in the worktree's config.worktree. Real `git commit`s in
// temp repos; each stand-in tool logs into the root of the checkout it is installed in.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { copyFromRepo, env, git, read, script, tempDir, write } from "./temp-repo.js";

const OXFMT = `#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const args = process.argv.slice(2);
fs.writeFileSync(path.join(__dirname, "../../ran-oxfmt"), "");
for (const file of args.filter((arg) => !arg.startsWith("--"))) {
  fs.writeFileSync(file, fs.readFileSync(file, "utf8").replaceAll("  ", " "));
}
`;

const OXLINT = `#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const files = process.argv.slice(2).filter((arg) => !arg.startsWith("--"));
fs.appendFileSync(path.join(__dirname, "../../linted"), files.map((file) => file + "\\n").join(""));
const bad = files.filter((file) => fs.readFileSync(file, "utf8").includes("LINT_ERROR"));
for (const file of bad) console.log("no-lint-error: " + file);
process.exit(bad.length === 0 ? 0 : 1);
`;

function standIns(root: string): void {
  script(root, "node_modules/.bin/oxfmt", OXFMT);
  script(root, "node_modules/.bin/oxlint", OXLINT);
}

/** A main checkout with the tracked hooks and a linked worktree under .claude/worktrees/, each with its tools. */
function checkouts() {
  const main = tempDir();
  git(main, "init", "-q", "-b", "main");
  copyFromRepo(main, ".githooks", ".claude/hooks/lib", "scripts/lib");
  write(main, ".gitignore", "node_modules/\nran-*\nlinted\n.claude/worktrees/\n");
  git(main, "add", "-A");
  git(main, "commit", "-qm", "init");
  git(main, "config", "core.hooksPath", ".githooks");
  const worktree = join(main, ".claude", "worktrees", "feature");
  git(main, "worktree", "add", "-q", "-b", "feature", worktree);
  standIns(main);
  standIns(worktree);
  return { main, worktree };
}

/** What Claude Code writes: the main checkout's .githooks as an absolute path, in either config scope. */
function absoluteHooksPath(main: string, worktree: string, scope: "shared" | "worktree"): void {
  const hooks = join(main, ".githooks");
  if (scope === "shared") {
    git(main, "config", "core.hooksPath", hooks);
    return;
  }
  git(main, "config", "extensions.worktreeConfig", "true");
  git(worktree, "config", "--worktree", "core.hooksPath", hooks);
}

// The hook lints once more per file after a failure, to name the files: compare the set.
const linted = (root: string): string[] => [...new Set(read(root, "linted").split("\n").filter(Boolean))];

function commit(root: string) {
  const run = spawnSync("git", ["commit", "-qm", "change"], { cwd: root, env, encoding: "utf8" });
  return { status: run.status, stderr: run.stderr };
}

function stage(root: string, file: string, content: string): void {
  write(root, file, content);
  git(root, "add", "--", file);
}

describe.each(["worktree", "shared"] as const)("pre-commit hook: absolute core.hooksPath in the %s config", (scope) => {
  it("lints the worktree's staged files with the worktree's tools and refuses the commit", () => {
    const { main, worktree } = checkouts();
    absoluteHooksPath(main, worktree, scope);
    stage(worktree, "bad.ts", "LINT_ERROR\n");

    const result = commit(worktree);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("no-lint-error: bad.ts");
    expect(linted(worktree)).toEqual(["bad.ts"]);
    expect(existsSync(join(main, "linted"))).toBe(false);
    expect(existsSync(join(main, "ran-oxfmt"))).toBe(false);
  });

  it("formats and re-stages in the worktree and leaves the main checkout untouched", () => {
    const { main, worktree } = checkouts();
    absoluteHooksPath(main, worktree, scope);
    stage(worktree, "a.ts", "const  a;\n");

    expect(commit(worktree).status).toBe(0);

    expect(git(worktree, "show", "HEAD:a.ts")).toBe("const a;\n");
    expect(read(worktree, "a.ts")).toBe("const a;\n");
    expect(git(worktree, "status", "--porcelain", "--untracked-files=no")).toBe("");
    expect(git(main, "status", "--porcelain")).toBe("");
    expect(existsSync(join(main, "a.ts"))).toBe(false);
  });

  it("runs the worktree's own hook module, not the main checkout's", () => {
    const { main, worktree } = checkouts();
    absoluteHooksPath(main, worktree, scope);
    write(
      worktree,
      ".githooks/pre-commit.mjs",
      'import { writeFileSync } from "node:fs";\nwriteFileSync("ran-own-module", "");\n',
    );
    stage(worktree, "a.ts", "a\n");

    expect(commit(worktree).status).toBe(0);

    expect(existsSync(join(worktree, "ran-own-module"))).toBe(true);
    expect(existsSync(join(worktree, "linted"))).toBe(false);
  });

  it("checks the worktree with the started copy's module when the worktree has none", () => {
    const { main, worktree } = checkouts();
    absoluteHooksPath(main, worktree, scope);
    git(worktree, "rm", "-q", ".githooks/pre-commit.mjs");
    stage(worktree, "bad.ts", "LINT_ERROR\n");

    const result = commit(worktree);

    expect(result.status).toBe(1);
    expect(linted(worktree)).toEqual(["bad.ts"]);
    expect(existsSync(join(main, "linted"))).toBe(false);
  });
});

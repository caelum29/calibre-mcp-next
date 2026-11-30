// The git pre-commit hook formats and lints what is staged, so a file edited through Bash cannot be
// committed unformatted or with lint errors (#79). Real `git commit`s in temp repos; the stand-in
// oxfmt "formats" by collapsing double spaces and the stand-in oxlint rejects the word LINT_ERROR.
import { spawnSync } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { copyFromRepo, env, git, read, script, tempDir, write } from "./temp-repo.js";

const OXFMT = `#!/usr/bin/env node
const fs = require("node:fs");
const format = (text) => text.replaceAll("  ", " ");
const args = process.argv.slice(2);
fs.writeFileSync("ran-oxfmt", "");
if (args.some((arg) => arg.startsWith("--stdin-filepath="))) {
  process.stdout.write(format(fs.readFileSync(0, "utf8")));
} else {
  for (const file of args.filter((arg) => !arg.startsWith("--"))) {
    fs.writeFileSync(file, format(fs.readFileSync(file, "utf8")));
  }
}
`;

const OXLINT = `#!/usr/bin/env node
const fs = require("node:fs");
const files = process.argv.slice(2).filter((arg) => !arg.startsWith("--"));
fs.appendFileSync("linted", files.map((file) => file + "\\n").join(""));
const bad = files.filter((file) => fs.readFileSync(file, "utf8").includes("LINT_ERROR"));
for (const file of bad) console.log("no-lint-error: " + file);
process.exit(bad.length === 0 ? 0 : 1);
`;

function standIns(root: string): void {
  script(root, "node_modules/.bin/oxfmt", OXFMT);
  script(root, "node_modules/.bin/oxlint", OXLINT);
}

/** A repo with the tracked hooks enabled and one commit, made before the hooks were switched on. */
function repo(root = tempDir()): string {
  git(root, "init", "-q", "-b", "main");
  copyFromRepo(root, ".githooks", ".claude/hooks/lib", "scripts/lib");
  write(root, ".gitignore", "node_modules/\nran-*\nlinted\n.claude/worktrees/\n");
  write(root, "old.ts", "old\n");
  git(root, "add", "-A");
  git(root, "commit", "-qm", "init");
  git(root, "config", "core.hooksPath", ".githooks");
  standIns(root);
  return root;
}

function commit(root: string) {
  const run = spawnSync("git", ["commit", "-qm", "change"], { cwd: root, env, encoding: "utf8" });
  return { status: run.status, stderr: run.stderr };
}

function stage(root: string, file: string, content: string): void {
  write(root, file, content);
  git(root, "add", "--", file);
}

const commits = (root: string): number => Number(git(root, "rev-list", "--count", "HEAD").trim());

describe("pre-commit hook", () => {
  it("formats a staged file and commits the formatted content", () => {
    const root = repo();
    stage(root, "a.ts", "const  a;\n");
    stage(root, "dir/with space.md", "a  title\n");

    expect(commit(root).status).toBe(0);

    expect(git(root, "show", "HEAD:a.ts")).toBe("const a;\n");
    expect(git(root, "show", "HEAD:dir/with space.md")).toBe("a title\n");
    expect(read(root, "a.ts")).toBe("const a;\n");
    expect(git(root, "status", "--porcelain", "--untracked-files=no")).toBe("");
  });

  it("lints only staged code files and leaves other extensions unformatted", () => {
    const root = repo();
    stage(root, "a.mjs", "a\n");
    stage(root, "b.md", "b\n");
    stage(root, "c.txt", "two  spaces\n");

    expect(commit(root).status).toBe(0);

    expect(read(root, "linted")).toBe("a.mjs\n");
    expect(git(root, "show", "HEAD:c.txt")).toBe("two  spaces\n");
  });

  it("refuses the commit on a lint error and names the file", () => {
    const root = repo();
    stage(root, "bad.ts", "LINT_ERROR\n");
    stage(root, "good.ts", "fine\n");

    const result = commit(root);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("no-lint-error: bad.ts");
    expect(result.stderr).toMatch(/^pre-commit: fix the lint errors in .*bad\.ts/m);
    expect(result.stderr).not.toMatch(/fix the lint errors in .*good\.ts/);
    expect(commits(root)).toBe(1);
  });

  it("does not re-stage a partially staged file, and fails naming it when it is unformatted", () => {
    const root = repo();
    stage(root, "a.ts", "const  a;\n");
    write(root, "a.ts", "const  a;\nunstaged\n");

    const result = commit(root);

    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/^pre-commit: a\.ts .*not formatted.*format .*stage/m);
    expect(git(root, "show", ":a.ts")).toBe("const  a;\n");
    expect(read(root, "a.ts")).toBe("const  a;\nunstaged\n");
    expect(commits(root)).toBe(1);
  });

  it("commits only the staged part of a partially staged file that is formatted", () => {
    const root = repo();
    stage(root, "a.ts", "staged\n");
    write(root, "a.ts", "staged\nun  staged\n");

    expect(commit(root).status).toBe(0);

    expect(git(root, "show", "HEAD:a.ts")).toBe("staged\n");
    expect(read(root, "a.ts")).toBe("staged\nun  staged\n");
  });

  it("ignores deleted files and still checks a renamed one", () => {
    const root = repo();
    stage(root, "gone.ts", "gone\n");
    git(root, "commit", "-qm", "add", "--no-verify");
    git(root, "rm", "-q", "gone.ts");
    git(root, "mv", "old.ts", "new.ts");

    expect(commit(root).status).toBe(0);

    expect(read(root, "linted")).toBe("new.ts\n");
  });

  it("lets the commit through with a note when the tools are not installed", () => {
    const root = repo();
    rmSync(join(root, "node_modules"), { recursive: true });
    stage(root, "a.ts", "const  a;\n");

    const result = commit(root);

    expect(result.status).toBe(0);
    expect(result.stderr).toMatch(/^pre-commit: .*node_modules\/\.bin\/oxfmt.*missing.*$/m);
    expect(git(root, "show", "HEAD:a.ts")).toBe("const  a;\n");
  });

  it("uses the tools of the worktree the commit happens in, not the main checkout's", () => {
    const main = repo();
    const worktree = join(main, ".claude", "worktrees", "feature");
    git(main, "worktree", "add", "-q", "-b", "feature", worktree);
    standIns(worktree);
    stage(worktree, "a.ts", "const  a;\n");

    expect(commit(worktree).status).toBe(0);

    expect(existsSync(join(worktree, "ran-oxfmt"))).toBe(true);
    expect(existsSync(join(main, "ran-oxfmt"))).toBe(false);
    expect(git(worktree, "show", "HEAD:a.ts")).toBe("const a;\n");
  });
});

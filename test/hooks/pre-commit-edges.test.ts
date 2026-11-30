// Edges where a git pre-commit hook can commit what it should refuse, or touch what it should not
// (#79): the staged content differs from the file on disk, symlinks, path commits, ignored files.
import { spawnSync } from "node:child_process";
import { readdirSync, rmSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { copyFromRepo, env, git, read, script, tempDir, write } from "./temp-repo.js";

// Like the real tool: formats every file it can parse, then exits 2 if one had a syntax error.
const OXFMT = `#!/usr/bin/env node
const fs = require("node:fs");
const format = (text) => text.replaceAll("  ", " ");
const args = process.argv.slice(2);
if (args.some((arg) => arg.startsWith("--stdin-filepath="))) {
  process.stdout.write(format(fs.readFileSync(0, "utf8")));
} else {
  for (const file of args.filter((arg) => !arg.startsWith("--"))) {
    const text = fs.readFileSync(file, "utf8");
    if (text.includes("SYNTAX_ERROR")) process.exitCode = 2;
    else fs.writeFileSync(file, format(text));
  }
}
`;

const OXLINT = `#!/usr/bin/env node
const fs = require("node:fs");
const files = process.argv.slice(2).filter((arg) => !arg.startsWith("--"));
const bad = files.filter((file) => fs.readFileSync(file, "utf8").includes("LINT_ERROR"));
for (const file of bad) console.log("no-lint-error: " + file);
process.exit(bad.length === 0 ? 0 : 1);
`;

function repo(): string {
  const root = tempDir();
  git(root, "init", "-q", "-b", "main");
  copyFromRepo(root, ".githooks", ".claude/hooks/lib", "scripts/lib");
  write(root, ".gitignore", "node_modules/\nignored/\n");
  git(root, "add", "-A");
  git(root, "commit", "-qm", "init");
  git(root, "config", "core.hooksPath", ".githooks");
  script(root, "node_modules/.bin/oxfmt", OXFMT);
  script(root, "node_modules/.bin/oxlint", OXLINT);
  return root;
}

function commit(root: string, ...paths: string[]) {
  const run = spawnSync("git", ["commit", "-qm", "change", ...paths], { cwd: root, env, encoding: "utf8" });
  return { status: run.status, stderr: run.stderr };
}

function stage(root: string, file: string, content: string): void {
  write(root, file, content);
  git(root, "add", "--", file);
}

describe("pre-commit hook: staged content differs from the file on disk", () => {
  it("lints the staged content when the error is fixed only on disk", () => {
    const root = repo();
    stage(root, "src/a.ts", "LINT_ERROR\n");
    write(root, "src/a.ts", "fixed\n");

    const result = commit(root);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("no-lint-error: src/a.ts");
    expect(result.stderr).toMatch(/^pre-commit: fix the lint errors in src\/a\.ts,/m);
    expect(readdirSync(join(root, "src"))).toEqual(["a.ts"]);
    expect(read(root, "src/a.ts")).toBe("fixed\n");
  });

  it("lints a staged file that was then deleted from disk", () => {
    const root = repo();
    stage(root, "a.ts", "LINT_ERROR\n");
    rmSync(join(root, "a.ts"));

    const result = commit(root);

    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/^pre-commit: fix the lint errors in a\.ts,/m);
  });
});

describe("pre-commit hook: what it must not rewrite or leave behind", () => {
  it("does not re-stage during `git commit <path>`, whose index is temporary", () => {
    const root = repo();
    stage(root, "a.ts", "one\n");
    git(root, "commit", "-qm", "add");
    write(root, "a.ts", "two  spaces\n");

    const result = commit(root, "a.ts");

    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/^pre-commit: a\.ts .*not formatted/m);
    expect(read(root, "a.ts")).toBe("two  spaces\n");
    expect(git(root, "show", ":a.ts")).toBe("one\n");
  });

  it("leaves the target of a staged symlink alone", () => {
    const root = repo();
    write(root, "target.txt", "two  spaces\n");
    symlinkSync("target.txt", join(root, "link.ts"));
    git(root, "add", "-A");

    expect(commit(root).status).toBe(0);

    expect(read(root, "target.txt")).toBe("two  spaces\n");
  });

  it("stages the files it did format when another one has a syntax error", () => {
    const root = repo();
    stage(root, "broken.ts", "SYNTAX_ERROR\n");
    stage(root, "good.ts", "const  a;\n");

    expect(commit(root).status).toBe(1);

    expect(git(root, "show", ":good.ts")).toBe("const a;\n");
    expect(git(root, "diff", "--name-only")).toBe("");
  });

  it("formats a force-added file in an ignored directory", () => {
    const root = repo();
    write(root, "ignored/a.ts", "const  a;\n");
    git(root, "add", "-f", "ignored/a.ts");

    const result = commit(root);

    expect(result).toEqual({ status: 0, stderr: "" });
    expect(git(root, "show", "HEAD:ignored/a.ts")).toBe("const a;\n");
  });
});

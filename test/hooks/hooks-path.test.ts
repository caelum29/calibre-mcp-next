// `pnpm worktree:setup` switches the tracked git hooks on (#79) and tells which core.hooksPath is in
// effect (#122). The script runs for real, in temp repos only: it writes the shared git config.
import { spawnSync } from "node:child_process";
import { delimiter, join } from "node:path";
import { describe, expect, it } from "vitest";
import { copyFromRepo, env, git, script, tempDir, write } from "./temp-repo.js";

const SHARED_HOOKS_LINE = /^git hooks: core\.hooksPath = \.githooks \(local config\)$/;

function checkout(): string {
  const root = tempDir();
  git(root, "init", "-q");
  copyFromRepo(root, "scripts");
  write(root, "mise.toml", '[tools]\nnode = "24"\n');
  // Equal lockfiles: dependencies count as installed, so setup runs no install.
  write(root, "pnpm-lock.yaml", "same\n");
  write(root, "node_modules/.pnpm/lock.yaml", "same\n");
  script(root, "bin/pnpm", "#!/bin/sh\nexit 0\n");
  return root;
}

function setup(root: string) {
  const run = spawnSync("node", [join(root, "scripts", "worktree-setup.mjs")], {
    cwd: root,
    env: { ...env, PATH: `${join(root, "bin")}${delimiter}${env["PATH"] ?? ""}` },
    encoding: "utf8",
  });
  return { status: run.status, lines: run.stdout.split("\n") };
}

describe("worktree setup: git hooks", () => {
  it("points core.hooksPath at the tracked hooks directory and says so, twice in a row", () => {
    const root = checkout();

    for (const run of [setup(root), setup(root)]) {
      expect(run.status).toBe(0);
      expect(run.lines.filter((line) => line.startsWith("git hooks:"))).toEqual([
        expect.stringMatching(SHARED_HOOKS_LINE),
      ]);
    }
    expect(git(root, "config", "--get-all", "core.hooksPath")).toBe(".githooks\n");
  });

  it("names a worktree-scope override in effect, warns about it and leaves it in place", () => {
    const main = checkout();
    git(main, "add", "-A");
    git(main, "commit", "-qm", "init");
    const worktree = join(main, ".claude", "worktrees", "feature");
    git(main, "worktree", "add", "-q", "-b", "feature", worktree);
    // What Claude Code writes when it creates a worktree.
    const absolute = join(main, ".githooks");
    git(main, "config", "extensions.worktreeConfig", "true");
    git(worktree, "config", "--worktree", "core.hooksPath", absolute);

    const run = setup(worktree);

    expect(run.status).toBe(0);
    expect(git(main, "config", "--local", "--get-all", "core.hooksPath")).toBe(".githooks\n");
    expect(git(worktree, "config", "--worktree", "--get-all", "core.hooksPath")).toBe(`${absolute}\n`);
    const hooks = run.lines.filter((line) => line.startsWith("git hooks:"));
    expect(hooks).toHaveLength(1);
    expect(hooks[0]).toContain(`core.hooksPath = ${absolute} (worktree config)`);
    expect(hooks[0]).toMatch(/overrides the shared \.githooks.*the hook still checks this worktree/);
  });
});

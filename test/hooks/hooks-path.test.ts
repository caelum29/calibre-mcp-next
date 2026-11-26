// `pnpm worktree:setup` switches the tracked git hooks on (#79). The script runs for real, in a temp
// repo only: core.hooksPath lives in the config that every worktree of a repository shares.
import { spawnSync } from "node:child_process";
import { delimiter, join } from "node:path";
import { describe, expect, it } from "vitest";
import { copyFromRepo, env, git, script, tempDir, write } from "./temp-repo.js";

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
      expect(run.lines).toContain("git hooks: core.hooksPath = .githooks");
    }
    expect(git(root, "config", "--get-all", "core.hooksPath")).toBe(".githooks\n");
  });
});

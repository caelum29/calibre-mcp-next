// A partial install (oxfmt present, oxlint not) must not refuse commits with a garbled lint error
// (#79): the file is still formatted, and CI's static check catches lint.
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { copyFromRepo, env, git, script, tempDir, write } from "./temp-repo.js";

const OXFMT = `#!/usr/bin/env node
const fs = require("node:fs");
for (const file of process.argv.slice(2).filter((arg) => !arg.startsWith("--"))) {
  fs.writeFileSync(file, fs.readFileSync(file, "utf8").replaceAll("  ", " "));
}
`;

describe("pre-commit hook: oxlint missing", () => {
  it("formats and re-stages, notes that oxlint is missing and lets the commit through", () => {
    const root = tempDir();
    git(root, "init", "-q", "-b", "main");
    copyFromRepo(root, ".githooks", ".claude/hooks/lib", "scripts/lib");
    write(root, ".gitignore", "node_modules/\n");
    git(root, "add", "-A");
    git(root, "commit", "-qm", "init");
    git(root, "config", "core.hooksPath", ".githooks");
    script(root, "node_modules/.bin/oxfmt", OXFMT);
    write(root, "a.ts", "const  a;\n");
    git(root, "add", "a.ts");

    const run = spawnSync("git", ["commit", "-qm", "change"], { cwd: root, env, encoding: "utf8" });

    expect({ status: run.status, stderr: run.stderr }).toEqual({
      status: 0,
      stderr: "pre-commit: node_modules/.bin/oxlint is missing, nothing linted (run `pnpm worktree:setup`)\n",
    });
    expect(git(root, "show", "HEAD:a.ts")).toBe("const a;\n");
  });
});

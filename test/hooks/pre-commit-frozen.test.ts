// The pre-commit hook refuses a commit that changes a line a RED commit added to a test, so the edit
// is caught before it lands instead of by `pnpm frozen:check` or CI (retro 12, #247; ADR-0014). Real
// `git commit`s in temp repos with silent stand-ins for oxfmt and oxlint.
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { copyFromRepo, env, git, script, tempDir, write } from "./temp-repo.js";

const TEST = 'import { readFileSync } from "node:fs";\nit("a", () => {\n  expect(a()).toBe(1);\n});\n';
const VARIABLE = "CALIBRE_MCP_FROZEN_EXCEPTION";

/** A repo whose `origin/main` is its first commit, on a branch `feature` with the hooks switched on. */
function repo(): string {
  const root = tempDir();
  git(root, "init", "-q", "-b", "main");
  copyFromRepo(root, ".githooks", ".claude/hooks/lib", "scripts/lib");
  write(root, ".gitignore", "node_modules/\n");
  write(root, "README.md", "start\n");
  git(root, "add", "-A");
  git(root, "commit", "-qm", "init");
  git(root, "update-ref", "refs/remotes/origin/main", "HEAD");
  git(root, "checkout", "-q", "-b", "feature");
  git(root, "config", "core.hooksPath", ".githooks");
  script(root, "node_modules/.bin/oxfmt", "#!/usr/bin/env node\n");
  script(root, "node_modules/.bin/oxlint", "#!/usr/bin/env node\n");
  return root;
}

interface CommitOptions {
  env?: NodeJS.ProcessEnv;
  amend?: boolean;
}

function commit(root: string, message: string, options: CommitOptions = {}) {
  const amend = options.amend === true ? ["--amend"] : [];
  const run = spawnSync("git", ["commit", "-q", ...amend, "-m", message], {
    cwd: root,
    env: { ...env, ...options.env },
    encoding: "utf8",
  });
  return { status: run.status, stderr: run.stderr };
}

function stage(root: string, files: Record<string, string>): void {
  for (const [path, text] of Object.entries(files)) write(root, path, text);
  git(root, "add", "-A");
}

/** A repo with a RED commit of TEST on its branch; returns the short sha the refusal names. */
function withRed(root = repo()) {
  stage(root, { "test/a.test.ts": TEST });
  expect(commit(root, "test(read): failing test for #7").status).toBe(0);
  return { root, red: git(root, "rev-parse", "--short=7", "HEAD").trim() };
}

const commits = (root: string): number => Number(git(root, "rev-list", "--count", "HEAD").trim());

describe("pre-commit hook: RED test lines", () => {
  it("refuses a commit that changes a RED line, naming the file, the line, the RED commit and the way through", () => {
    const { root, red } = withRed();
    stage(root, { "test/a.test.ts": TEST.replace("toBe(1)", "toBe(2)") });

    const result = commit(root, "feat(read): a");

    expect(result.status).toBe(1);
    expect(result.stderr).toContain(`test/a.test.ts:3 (RED ${red})  expect(a()).toBe(1);`);
    expect(result.stderr).toContain(VARIABLE);
    expect(result.stderr).toContain("## Frozen-test exception");
    expect(result.stderr).toMatch(/amend/i);
    expect(commits(root)).toBe(2);
  });

  it("names the second-import-line fix when the changed RED line is an import", () => {
    const { root, red } = withRed();
    stage(root, { "test/a.test.ts": TEST.replace("{ readFileSync }", "{ existsSync, readFileSync }") });

    const result = commit(root, "feat(read): a");

    expect(result.status).toBe(1);
    expect(result.stderr).toContain(`test/a.test.ts:1 (RED ${red})  import { readFileSync } from "node:fs";`);
    expect(result.stderr).toContain("put the new name on a second import line from the same module");
  });

  it("passes a second import line from the same module that leaves the RED line alone", () => {
    const { root } = withRed();
    stage(root, { "test/a.test.ts": `${TEST}import { existsSync } from "node:fs";\n` });

    const result = commit(root, "feat(read): a");

    expect(result).toEqual({ status: 0, stderr: "" });
  });

  it(`lets a file named in ${VARIABLE} through, and reminds that the PR body needs the exception`, () => {
    const { root } = withRed();
    stage(root, { "test/a.test.ts": TEST.replace("toBe(1)", "toBe(2)") });

    const result = commit(root, "feat(read): a", { env: { [VARIABLE]: "test/b.test.ts,test/a.test.ts" } });

    expect(result.status).toBe(0);
    expect(result.stderr).toMatch(/^pre-commit: .*test\/a\.test\.ts.*"## Frozen-test exception"/m);
    expect(commits(root)).toBe(3);
  });

  it(`still refuses a changed RED line in a file ${VARIABLE} does not name`, () => {
    const { root } = withRed();
    stage(root, { "test/a.test.ts": TEST.replace("toBe(1)", "toBe(2)") });

    expect(commit(root, "feat(read): a", { env: { [VARIABLE]: "test/b.test.ts" } }).status).toBe(1);
  });

  it("refuses amending the RED commit with a changed RED line, since its lines are at HEAD", () => {
    const { root } = withRed();
    stage(root, { "test/a.test.ts": TEST.replace("toBe(1)", "toBe(2)") });

    const result = commit(root, "test(read): failing test for #7", { amend: true });

    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/amend/i);
  });

  it("says nothing when the commit stages no test file", () => {
    const { root } = withRed();
    stage(root, { "src/a.ts": "export const a = () => 1;\n", "test/a.test.ts": TEST });

    expect(commit(root, "feat(read): a")).toEqual({ status: 0, stderr: "" });
  });

  it("says nothing when the branch has no RED commit", () => {
    const root = repo();
    stage(root, { "test/a.test.ts": TEST });
    expect(commit(root, "test(read): a").status).toBe(0);
    stage(root, { "test/a.test.ts": TEST.replace("toBe(1)", "toBe(2)") });

    expect(commit(root, "feat(read): a")).toEqual({ status: 0, stderr: "" });
  });

  it("passes with a one-line notice when origin/main cannot be resolved", () => {
    const { root } = withRed();
    git(root, "update-ref", "-d", "refs/remotes/origin/main");
    stage(root, { "test/a.test.ts": TEST.replace("toBe(1)", "toBe(2)") });

    const result = commit(root, "feat(read): a");

    expect(result.status).toBe(0);
    expect(result.stderr).toMatch(/^pre-commit: origin\/main .*RED test lines not checked.*\n$/);
    expect(result.stderr.split("\n")).toHaveLength(2);
  });
});

describe("pre-commit hook: RED test lines, review follow-ups (#247)", () => {
  it(`says nothing when ${VARIABLE} is set but no RED line changed`, () => {
    const { root } = withRed();
    stage(root, { "test/a.test.ts": `${TEST}it("b", () => {});\n` });

    expect(commit(root, "feat(read): a", { env: { [VARIABLE]: "test/a.test.ts" } })).toEqual({ status: 0, stderr: "" });
  });

  it(`takes a ${VARIABLE} path written with a leading ./`, () => {
    const { root } = withRed();
    stage(root, { "test/a.test.ts": TEST.replace("toBe(1)", "toBe(2)") });

    expect(commit(root, "feat(read): a", { env: { [VARIABLE]: "./test/a.test.ts" } }).status).toBe(0);
  });
});

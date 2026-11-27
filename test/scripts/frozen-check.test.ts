// A RED commit (`test(<scope>): failing test for #<n>`) freezes the lines it adds to test files: a
// later commit on the branch that changes or removes one needs a Frozen-test exception in the PR body
// (ADR-0014, #100). Runs against throwaway git repositories: `main`, then a branch off it.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { frozenCheck } from "../../scripts/lib/frozen-check.mjs";
import { git, tempDir, write } from "../hooks/temp-repo.js";

const TEST = 'it("a", () => {\n  expect(a()).toBe(1);\n  expect(a()).toBe(2);\n});\n';
const FIX =
  'Restore it, or add a "## Frozen-test exception" section to the PR body that names each file and why (ADR-0014).';

/** A repository with one commit on `main` and a branch `feature` checked out on top of it. */
function repo(): string {
  const root = tempDir();
  git(root, "init", "-q", "-b", "main");
  commit(root, "chore: start", { "README.md": "start\n" });
  git(root, "checkout", "-q", "-b", "feature");
  return root;
}

/** Writes `files`, commits them with `message` and returns the short sha the report prints. */
function commit(root: string, message: string, files: Record<string, string> = {}): string {
  for (const [path, text] of Object.entries(files)) write(root, path, text);
  git(root, "add", "-A");
  git(root, "commit", "-q", "--allow-empty", "-m", message);
  return git(root, "rev-parse", "HEAD").trim().slice(0, 7);
}

const check = (root: string, body?: string) => frozenCheck({ cwd: root, base: "main", body });

/** A branch whose second commit changes a line its RED commit added. */
function changed() {
  const root = repo();
  const red = commit(root, "test(read): failing test for #7", { "test/read/a.test.ts": TEST });
  commit(root, "feat(read): a", { "test/read/a.test.ts": TEST.replace("toBe(2)", "toBe(3)") });
  return { root, red };
}

describe("frozenCheck", () => {
  it("passes with a notice when the branch has no RED commit", () => {
    const root = repo();
    commit(root, "docs: explain", { "docs/a.md": "a\n" });
    expect(check(root)).toEqual({
      code: 0,
      report:
        "frozen-check: no RED commit (`test(<scope>): failing test for #<n>`) on this branch since main, nothing is frozen",
    });
  });

  it("passes when every line a RED commit added to a test is still there", () => {
    const root = repo();
    commit(root, "test(read): failing test for #7", { "test/a.test.ts": TEST });
    commit(root, "feat(read): a", { "src/a.ts": "export const a = () => 1;\n" });
    expect(check(root)).toEqual({
      code: 0,
      report: "frozen-check: all 4 RED test lines from 1 RED commit are at HEAD",
    });
  });

  it("fails on a RED line removed later, naming the file, its line, the RED commit and the fix", () => {
    const root = repo();
    const red = commit(root, "test(read): failing test for #7", { "test/a.test.ts": TEST });
    commit(root, "feat(read): a", { "test/a.test.ts": 'it("a", () => {\n  expect(a()).toBe(1);\n});\n' });
    expect(check(root)).toEqual({
      code: 1,
      report: [
        `test/a.test.ts:3 (RED ${red})  expect(a()).toBe(2);`,
        `frozen-check: 1 of 4 RED test lines changed or removed. ${FIX}`,
      ].join("\n"),
    });
  });

  it("fails on a changed RED line like on a removed one", () => {
    const root = repo();
    const red = commit(root, "test(read): failing test for #7", { "test/a.test.ts": TEST });
    commit(root, "feat(read): a", { "test/a.test.ts": TEST.replace("toBe(2)", "toBe(3)") });
    expect(check(root)).toEqual({
      code: 1,
      report: [
        `test/a.test.ts:3 (RED ${red})  expect(a()).toBe(2);`,
        `frozen-check: 1 of 4 RED test lines changed or removed. ${FIX}`,
      ].join("\n"),
    });
  });

  it("passes a re-indented RED line: lines compare trimmed, with whitespace collapsed", () => {
    const root = repo();
    commit(root, "test(read): failing test for #7", { "test/a.test.ts": TEST });
    commit(root, "style: indent", {
      "test/a.test.ts":
        'describe("a", () => {\n  it("a",  () => {\n      expect(a()).toBe(1);\n\texpect(a()).toBe(2);\n  });\n});\n',
    });
    expect(check(root).code).toBe(0);
  });

  it("leaves lines added after the RED commit free to change", () => {
    const root = repo();
    commit(root, "test(read): failing test for #7", { "test/a.test.ts": TEST });
    commit(root, "feat(read): a", { "test/a.test.ts": `${TEST}it("b", () => expect(b()).toBe(1));\n` });
    commit(root, "fix(read): b", { "test/a.test.ts": `${TEST}it("b", () => expect(b()).toBe(9));\n` });
    expect(check(root).code).toBe(0);
  });

  it("fails when one of two equal RED lines is removed", () => {
    const root = repo();
    const red = commit(root, "test(read): failing test for #7", {
      "test/a.test.ts": "expect(a).toBe(1);\nexpect(a).toBe(1);\n",
    });
    commit(root, "feat(read): a", { "test/a.test.ts": "expect(a).toBe(1);\n" });
    expect(check(root).report.split("\n")[0]).toBe(`test/a.test.ts:2 (RED ${red})  expect(a).toBe(1);`);
  });

  it("follows a test file git sees as renamed, and reports it under its new path", () => {
    const root = repo();
    const red = commit(root, "test(read): failing test for #7", { "test/a.test.ts": TEST });
    mkdirSync(join(root, "test/read")); // git mv makes no directory
    git(root, "mv", "test/a.test.ts", "test/read/a.test.ts");
    commit(root, "refactor: move");
    expect(check(root).code).toBe(0);
    commit(root, "feat(read): a", { "test/read/a.test.ts": TEST.replace("toBe(2)", "toBe(3)") });
    expect(check(root).report.split("\n")[0]).toBe(`test/read/a.test.ts:3 (RED ${red})  expect(a()).toBe(2);`);
  });

  it("reports every line of a RED test file deleted later", () => {
    const root = repo();
    commit(root, "test(read): failing test for #7", { "test/a.test.ts": "expect(a).toBe(1);\n" });
    git(root, "rm", "-q", "test/a.test.ts");
    commit(root, "refactor: drop a");
    expect(check(root).code).toBe(1);
  });

  it("freezes test and contract files only, not fakes or source", () => {
    const root = repo();
    const red = commit(root, "test(read): failing test for #7", {
      "src/a.ts": "export const a = 1;\n",
      "test/fakes/a.ts": "export const fake = 1;\n",
      "test/contracts/a.contract.ts": "expect(a).toBe(1);\n",
    });
    commit(root, "feat(read): a", {
      "src/a.ts": "export const a = 2;\n",
      "test/fakes/a.ts": "export const fake = 2;\n",
      "test/contracts/a.contract.ts": "expect(a).toBe(2);\n",
    });
    expect(check(root).report).toBe(
      [
        `test/contracts/a.contract.ts:1 (RED ${red})  expect(a).toBe(1);`,
        `frozen-check: 1 of 1 RED test lines changed or removed. ${FIX}`,
      ].join("\n"),
    );
  });

  it("checks the lines of each RED commit on the branch, a subject without a scope included", () => {
    const root = repo();
    commit(root, "test(read): failing test for #7", { "test/a.test.ts": "expect(a).toBe(1);\n" });
    const second = commit(root, "test: failing test for #8", { "test/b.test.ts": "expect(b).toBe(1);\n" });
    commit(root, "feat(read): b", { "test/b.test.ts": "expect(b).toBe(2);\n" });
    expect(check(root).report).toBe(
      [
        `test/b.test.ts:1 (RED ${second})  expect(b).toBe(1);`,
        `frozen-check: 1 of 2 RED test lines changed or removed. ${FIX}`,
      ].join("\n"),
    );
  });

  it("ignores RED commits already on the base and commits whose subject only looks alike", () => {
    const root = repo();
    git(root, "checkout", "-q", "main");
    commit(root, "test(read): failing test for #7", { "test/a.test.ts": "expect(a).toBe(1);\n" });
    git(root, "checkout", "-q", "-B", "feature");
    commit(root, "test(read): more tests for #7", { "test/b.test.ts": "expect(b).toBe(1);\n" });
    commit(root, "feat(read): a", {
      "test/a.test.ts": "expect(a).toBe(2);\n",
      "test/b.test.ts": "expect(b).toBe(2);\n",
    });
    expect(check(root).code).toBe(0);
  });

  describe("with a Frozen-test exception in the PR body", () => {
    it("passes when the section names each changed file, and still lists the lines", () => {
      const { root, red } = changed();
      const body = "## Summary\n\nx\n\n## Frozen-test exception\n\n- `a.test.ts`: the RED guessed the fixture wrong.\n";
      expect(check(root, body)).toEqual({
        code: 0,
        report: [
          `test/read/a.test.ts:3 (RED ${red})  expect(a()).toBe(2);`,
          'frozen-check: 1 of 4 RED test lines changed or removed, excepted by the PR body\'s "## Frozen-test exception" section',
        ].join("\n"),
      });
    });

    it("fails when the section does not name a changed file", () => {
      const { root, red } = changed();
      const body = "## Frozen-test exception\n\nThe fixture was wrong.\n\n## Test plan\n\ntest/read/a.test.ts runs.\n";
      expect(check(root, body)).toEqual({
        code: 1,
        report: [
          `test/read/a.test.ts:3 (RED ${red})  expect(a()).toBe(2);`,
          'frozen-check: the PR body\'s "## Frozen-test exception" section does not name test/read/a.test.ts: name each changed file and why',
        ].join("\n"),
      });
    });

    it("fails as with no section when the section is empty or the heading differs", () => {
      const { root } = changed();
      expect(check(root, "## Frozen-test exception\n\n## Notes\n\na.test.ts\n").code).toBe(1);
      expect(check(root, "## Frozen test exceptions\n\na.test.ts: fixture\n").code).toBe(1);
    });
  });
});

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
  'Restore it, or ask Artem and add a "## Frozen-test exception" section to the PR body that names each file, why, and his approval with the kind of change (ADR-0014).';
const APPROVED = "Approved by Artem 2026-12-02: kind 2 yes";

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
      const body =
        "## Summary\n\nx\n\n## Frozen-test exception\n\n- `a.test.ts`: the RED guessed the fixture wrong.\n  Approved by Artem 2026-12-02: kind 2 yes\n";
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

// Cases the mutation run of scripts/lib/frozen-check.mjs found untested (ADR-0018).
/** A branch whose last commit changes one RED line in each of `paths`. */
function changedFiles(...paths: string[]) {
  const root = repo();
  commit(
    root,
    "test(read): failing test for #7",
    Object.fromEntries(paths.map((path) => [path, "expect(a).toBe(1);\n"])),
  );
  commit(root, "feat(read): a", Object.fromEntries(paths.map((path) => [path, "expect(a).toBe(2);\n"])));
  return root;
}

/** An exception for wrong fixtures in `names`, approved by Artem. */
const approvedFixtures = (names: string) => `## Frozen-test exception\n\n- ${names}: fixtures. ${APPROVED}\n`;

/** `expect(x).toBe(n);` for each n from `from` to `to`, one per line. */
const lines = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => `expect(x).toBe(${from + i});\n`).join("");

describe("frozenCheck, edge cases", () => {
  it("fails on a RED line whose inner spaces were removed", () => {
    const root = repo();
    commit(root, "test(read): failing test for #7", { "test/a.test.ts": "expect(a + b).toBe(1);\n" });
    commit(root, "style: squeeze", { "test/a.test.ts": "expect(a+b).toBe(1);\n" });
    expect(check(root).code).toBe(1);
  });

  it("does not freeze blank lines", () => {
    const root = repo();
    commit(root, "test(read): failing test for #7", { "test/a.test.ts": "expect(a).toBe(1);\n\nexpect(b).toBe(1);\n" });
    commit(root, "style: join", { "test/a.test.ts": "expect(a).toBe(1);\nexpect(b).toBe(1);\n" });
    expect(check(root)).toEqual({
      code: 0,
      report: "frozen-check: all 2 RED test lines from 1 RED commit are at HEAD",
    });
  });

  it("counts several RED commits in the pass line", () => {
    const root = repo();
    commit(root, "test(read): failing test for #7", { "test/a.test.ts": "expect(a).toBe(1);\n" });
    commit(root, "test(read): failing test for #7", { "test/b.test.ts": "expect(b).toBe(1);\n" });
    expect(check(root).report).toBe("frozen-check: all 2 RED test lines from 2 RED commits are at HEAD");
  });

  it("numbers the lines of a RED hunk that starts past line 9 and adds ten or more", () => {
    const root = repo();
    commit(root, "test(read): ten lines", { "test/a.test.ts": lines(1, 10) });
    const red = commit(root, "test(read): failing test for #7", { "test/a.test.ts": lines(1, 21) });
    commit(root, "feat(read): x", { "test/a.test.ts": lines(1, 20) });
    expect(check(root).report.split("\n")[0]).toBe(`test/a.test.ts:21 (RED ${red})  expect(x).toBe(21);`);
  });

  it("follows a rename made in a commit that also changes other files", () => {
    const root = repo();
    commit(root, "test(read): failing test for #7", { "src/a.ts": "export const a = 1;\n", "test/b.test.ts": TEST });
    mkdirSync(join(root, "test/read"));
    git(root, "mv", "test/b.test.ts", "test/read/b.test.ts");
    commit(root, "refactor: move", { "src/a.ts": "export const a = 2;\n" });
    expect(check(root).code).toBe(0);
  });

  it("returns exit code 2 with git's message when the base does not exist", () => {
    const root = repo();
    const result = frozenCheck({ cwd: root, base: "nowhere" });
    expect([result.code, result.report]).toEqual([
      2,
      expect.stringMatching(/^frozen-check: git log .* failed: fatal: /),
    ]);
  });

  it("keeps a ### subheading and a # inside a line within the section", () => {
    const body = `## Frozen-test exception\n\n### Why\n\n- Book # 1075 has other front matter, so a.test.ts expects it. ${APPROVED}\n`;
    expect(check(changedFiles("test/a.test.ts"), body).code).toBe(0);
  });

  it("reads a section that ends the body without a newline", () => {
    const body = `## Frozen-test exception\n\n- a.test.ts: the fixture. ${APPROVED}`;
    expect(check(changedFiles("test/a.test.ts"), body).code).toBe(0);
  });

  it("takes a heading with several spaces after ##", () => {
    const body = `##   Frozen-test exception\n\n- a.test.ts: the fixture. ${APPROVED}\n`;
    expect(check(changedFiles("test/a.test.ts"), body).code).toBe(0);
  });

  it("treats a section of blank lines as no section", () => {
    const body = "## Frozen-test exception\n\n  \n\n## Notes\n\na.test.ts\n";
    expect(check(changedFiles("test/a.test.ts"), body).report.endsWith(FIX)).toBe(true);
  });

  it("needs the heading: a body that names the file without it fails", () => {
    expect(check(changedFiles("test/a.test.ts"), "a.test.ts: the fixture was wrong\n").code).toBe(1);
  });

  it("needs the heading at the start of a line", () => {
    const body = "We keep the ## Frozen-test exception rule.\n\na.test.ts: the fixture was wrong\n";
    expect(check(changedFiles("test/a.test.ts"), body).code).toBe(1);
  });

  it("names every changed file the section leaves out", () => {
    const report = check(
      changedFiles("test/a.test.ts", "test/b.test.ts"),
      "## Frozen-test exception\n\nfixtures\n",
    ).report;
    expect(report.split("\n").at(-1)).toBe(
      'frozen-check: the PR body\'s "## Frozen-test exception" section does not name test/a.test.ts, test/b.test.ts: name each changed file and why',
    );
  });

  it("needs the path, not the bare name, of two changed files that share a name", () => {
    const root = changedFiles("test/read/a.test.ts", "test/write/a.test.ts");
    expect(check(root, approvedFixtures("a.test.ts")).code).toBe(1);
    expect(check(root, approvedFixtures("test/read/a.test.ts, test/write/a.test.ts")).code).toBe(0);
  });

  it("takes bare names when the changed files' names differ", () => {
    const root = changedFiles("test/read/a.test.ts", "test/write/b.test.ts");
    const body = `## Frozen-test exception\n\n- a.test.ts and b.test.ts: fixtures. ${APPROVED}\n`;
    expect(check(root, body).code).toBe(0);
  });

  it("recognises a RED commit for an issue number of several digits", () => {
    const root = repo();
    commit(root, "test(read): failing test for #100", { "test/a.test.ts": "expect(a).toBe(1);\n" });
    commit(root, "feat(read): a", { "test/a.test.ts": "expect(a).toBe(2);\n" });
    expect(check(root).code).toBe(1);
  });

  it("does not take a revert of a RED commit for a RED commit", () => {
    const root = repo();
    commit(root, 'Revert "test(read): failing test for #7"', { "test/a.test.ts": "expect(a).toBe(1);\n" });
    commit(root, "feat(read): a", { "test/a.test.ts": "expect(a).toBe(2);\n" });
    expect(check(root).code).toBe(0);
  });

  it("freezes .test.mjs files too", () => {
    const root = repo();
    commit(root, "test(tooling): failing test for #7", { "test/a.test.mjs": "expect(a).toBe(1);\n" });
    commit(root, "feat(tooling): a", { "test/a.test.mjs": "expect(a).toBe(2);\n" });
    expect(check(root).code).toBe(1);
  });

  it("freezes the new side of a line the RED commit changed, not the old one", () => {
    const root = repo();
    git(root, "checkout", "-q", "main");
    commit(root, "test(read): a", { "test/a.test.ts": "expect(a).toBe(0);\n" });
    git(root, "checkout", "-q", "-B", "feature");
    commit(root, "test(read): failing test for #7", { "test/a.test.ts": "expect(a).toBe(1);\n" });
    expect(check(root)).toEqual({
      code: 0,
      report: "frozen-check: all 1 RED test lines from 1 RED commit are at HEAD",
    });
  });
});

/** A PR body with `items` under its Frozen-test exception section. */
const exception = (items: string) => `## Frozen-test exception\n\n${items}\n\n## Test plan\n\nran\n`;
const askFor = (files: string) =>
  `frozen-check: the PR body's "## Frozen-test exception" section has no approval with a kind for ${files}: ask Artem and write \`Approved by Artem <YYYY-MM-DD>: kind <N> …\` into the list item that names each file. N is the kind of change, and Artem types it in his approval: 1 moved word for word, 2 a bug in the test itself, 3 adapted to the code or to another feature, 4 the meaning of the acceptance criterion changed.`;
const lastLine = (root: string, body: string) => check(root, body).report.split("\n").at(-1);

// PR #340 and PR #321 changed RED lines under an exception nobody approved (retro 18, #345)
describe("frozenCheck: Artem approves each excepted file (#345)", () => {
  it.each([
    ["on the item's line", `- a.test.ts: the fixture. ${APPROVED}`],
    ["on an indented line", `- a.test.ts: the fixture.\n  ${APPROVED}`],
    ["in a nested bullet", `- a.test.ts: the fixture.\n  - ${APPROVED}`],
    ["with a bold label", "- a.test.ts: the fixture.\n  **Approved by Artem 2026-12-02:** kind 2 yes"],
    ["in a body with CRLF line ends", `- a.test.ts: the fixture.\r\n  ${APPROVED}`],
  ])("passes an approval %s", (_label, items) => {
    expect(check(changedFiles("test/a.test.ts"), exception(items)).code).toBe(0);
  });

  it.each([
    ["no approval", "- a.test.ts: the fixture."],
    ["an approval without a kind (#600)", "- a.test.ts: the fixture. Approved by Artem 2026-12-13: frozen ok"],
    ["a kind out of range (#600)", "- a.test.ts: the fixture. Approved by Artem 2026-12-13: kind 5"],
    ["a bare approval", "- a.test.ts: the fixture. Approved by Artem"],
    ["an approval without a date", "- a.test.ts: the fixture. Approved by Artem: yes"],
    ["an approval without a word", "- a.test.ts: the fixture. Approved by Artem 2026-12-02:"],
    ["someone else's approval", "- a.test.ts: the fixture. Approved by Claude 2026-12-02: yes"],
    ["a decision on a Deviation", "- a.test.ts: the fixture. Decided by Artem 2026-12-02: (a)"],
    ["an approval in a comment", `- a.test.ts: the fixture. <!-- ${APPROVED} -->`],
    ["an approval of another item", `- a.test.ts: the fixture.\n- b.test.ts: the fixture. ${APPROVED}`],
    ["no list item", `a.test.ts: the fixture. ${APPROVED}`],
  ])("fails %s, and says to ask Artem", (_label, items) => {
    const root = changedFiles("test/a.test.ts");
    expect([check(root, exception(items)).code, lastLine(root, exception(items))]).toEqual([
      1,
      askFor("test/a.test.ts"),
    ]);
  });

  it("names only the files not approved", () => {
    const root = changedFiles("test/a.test.ts", "test/b.test.ts", "test/c.test.ts");
    const items = `- a.test.ts: x.\n- b.test.ts: y. ${APPROVED}\n- c.test.ts: z.`;
    expect(lastLine(root, exception(items))).toBe(askFor("test/a.test.ts, test/c.test.ts"));
  });

  it("fails a file approved in one item and not in another that names it", () => {
    const items = `- a.test.ts: x. ${APPROVED}\n- a.test.ts: y.`;
    expect(check(changedFiles("test/a.test.ts"), exception(items)).code).toBe(1);
  });
});

// The pre-commit hook runs the check on what is about to be committed: the staged index, not HEAD,
// so an edit to a RED line is refused before it lands rather than in CI (retro 12, #247)
const INDEX_FAILED = "frozen-check: 1 of 4 RED test lines changed or removed in the staged files";
const IMPORT_HINT =
  "  an import line: leave it as it is and put the new name on a second import line from the same module";

const staged = (root: string, excepted?: string[]) =>
  frozenCheck({ cwd: root, base: "main", against: "index", excepted });

/** A branch with one RED commit, and `files` written and staged on top of it. */
function stagedOnRed(files: Record<string, string>) {
  const root = repo();
  const red = commit(root, "test(read): failing test for #7", { "test/a.test.ts": TEST });
  for (const [path, text] of Object.entries(files)) write(root, path, text);
  git(root, "add", "-A");
  return { root, red };
}

describe("frozenCheck against the index", () => {
  it("fails on a staged change to a RED line, naming the file, its line and the RED commit", () => {
    const { root, red } = stagedOnRed({ "test/a.test.ts": TEST.replace("toBe(2)", "toBe(3)") });
    expect(staged(root)).toEqual({
      code: 1,
      report: [`test/a.test.ts:3 (RED ${red})  expect(a()).toBe(2);`, INDEX_FAILED].join("\n"),
    });
  });

  it("passes the same staged change when compared with HEAD, as the CLI does", () => {
    const { root } = stagedOnRed({ "test/a.test.ts": TEST.replace("toBe(2)", "toBe(3)") });
    expect(check(root).code).toBe(0);
  });

  it("passes a staged line added beside the RED lines", () => {
    const { root } = stagedOnRed({ "test/a.test.ts": `${TEST}it("b", () => {});\n` });
    expect(staged(root)).toEqual({
      code: 0,
      report: "frozen-check: all 4 RED test lines from 1 RED commit are in the staged files",
    });
  });

  it("reads the staged content, not the file on disk", () => {
    const { root } = stagedOnRed({});
    write(root, "test/a.test.ts", "unstaged rewrite\n");
    expect(staged(root).code).toBe(0);
  });

  it("fails on a staged deletion of the test file", () => {
    const { root } = stagedOnRed({});
    git(root, "rm", "-q", "test/a.test.ts");
    expect(staged(root).report.split("\n").at(-1)).toBe(
      "frozen-check: 4 of 4 RED test lines changed or removed in the staged files",
    );
  });

  it("follows a staged rename of the test file", () => {
    const { root } = stagedOnRed({});
    git(root, "mv", "test/a.test.ts", "test/b.test.ts");
    expect(staged(root).code).toBe(0);
  });

  it("names the second-import-line fix under a changed RED import line", () => {
    const root = repo();
    const red = commit(root, "test(read): failing test for #7", {
      "test/a.test.ts": 'import { readFileSync } from "node:fs";\n',
    });
    write(root, "test/a.test.ts", 'import { existsSync, readFileSync } from "node:fs";\n');
    git(root, "add", "-A");
    expect(staged(root)).toEqual({
      code: 1,
      report: [
        `test/a.test.ts:1 (RED ${red})  import { readFileSync } from "node:fs";`,
        IMPORT_HINT,
        "frozen-check: 1 of 1 RED test lines changed or removed in the staged files",
      ].join("\n"),
    });
  });

  it("passes a second import line from the same module that leaves the RED one alone", () => {
    const root = repo();
    commit(root, "test(read): failing test for #7", { "test/a.test.ts": 'import { readFileSync } from "node:fs";\n' });
    write(root, "test/a.test.ts", 'import { readFileSync } from "node:fs";\nimport { existsSync } from "node:fs";\n');
    git(root, "add", "-A");
    expect(staged(root).code).toBe(0);
  });

  it("lets a changed RED line through in an excepted file, and still reports it", () => {
    const { root, red } = stagedOnRed({ "test/a.test.ts": TEST.replace("toBe(2)", "toBe(3)") });
    expect(staged(root, ["test/a.test.ts"])).toEqual({
      code: 0,
      report: [
        `test/a.test.ts:3 (RED ${red})  expect(a()).toBe(2);`,
        "frozen-check: 1 of 4 RED test lines changed or removed, all in excepted files: test/a.test.ts",
      ].join("\n"),
    });
  });

  it("still fails on a changed RED line in a file the exception does not name", () => {
    const { root } = stagedOnRed({ "test/a.test.ts": TEST.replace("toBe(2)", "toBe(3)") });
    expect(staged(root, ["test/b.test.ts"]).code).toBe(1);
  });

  it("checks the RED commit itself when it is being amended: its lines are at HEAD", () => {
    const { root } = stagedOnRed({ "test/a.test.ts": TEST.replace("toBe(1)", "toBe(0)") });
    expect(staged(root).code).toBe(1);
  });
});

/** A RED commit of two test files, both then changed and staged. */
function twoChanged() {
  const root = repo();
  commit(root, "test(read): failing test for #7", { "test/a.test.ts": TEST, "test/b.test.ts": TEST });
  const changedTest = TEST.replace("toBe(2)", "toBe(3)");
  for (const path of ["test/a.test.ts", "test/b.test.ts"]) write(root, path, changedTest);
  git(root, "add", "-A");
  return root;
}

describe("frozenCheck against the index: several files (#247 mutants)", () => {
  it("fails when one changed file is excepted and the other is not", () => {
    expect(staged(twoChanged(), ["test/a.test.ts"]).code).toBe(1);
  });

  it("names every excepted file that let a changed line through", () => {
    expect(staged(twoChanged(), ["test/a.test.ts", "test/b.test.ts"]).report.split("\n").at(-1)).toBe(
      "frozen-check: 2 of 8 RED test lines changed or removed, all in excepted files: test/a.test.ts, test/b.test.ts",
    );
  });
});

describe("frozenCheck: an approval quoted in a code span (#603)", () => {
  it("fails a file whose item only quotes an approval, and says to ask Artem", () => {
    const root = changedFiles("test/a.test.ts");
    const body = exception(`- a.test.ts: the fixture. The form is \`${APPROVED}\`.`);
    expect([check(root, body).code, lastLine(root, body)]).toEqual([1, askFor("test/a.test.ts")]);
  });

  it("passes an approval on a line with code spans", () => {
    const items = `- \`a.test.ts\`: the fixture of \`a()\`. ${APPROVED}`;
    expect(check(changedFiles("test/a.test.ts"), exception(items)).code).toBe(0);
  });
});

describe("frozenCheck: an approval quoted in a fenced block (#604)", () => {
  it("fails a file whose item only quotes an approval in an indented fence, and says to ask Artem", () => {
    const root = changedFiles("test/a.test.ts");
    const body = exception(`- a.test.ts: the fixture. The form:\n\n  \`\`\`\n  ${APPROVED}\n  \`\`\``);
    expect([check(root, body).code, lastLine(root, body)]).toEqual([1, askFor("test/a.test.ts")]);
  });
});

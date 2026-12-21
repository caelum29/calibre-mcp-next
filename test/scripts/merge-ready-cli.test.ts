// The CLI of the required `merge-ready` CI job: guard-git's merge check on every PR, so a merge with the
// GitHub button or from a cloud thread is held too (#345). Git is real, on a throwaway repository.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { env, git, tempDir, write } from "../hooks/temp-repo.js";
import { ghCalls, ghEnv, type IssueAnswers } from "./issue-gh.js";

const CLI = join(import.meta.dirname, "../../scripts/merge-ready.mjs");
const UNKNOWN_SHA = "0123456789abcdef0123456789abcdef01234567";

function commit(root: string, file: string): string {
  write(root, file, `${file}\n`);
  git(root, "add", file);
  git(root, "commit", "-q", "-m", file);
  return git(root, "rev-parse", "HEAD").trim();
}

/** A checkout of a PR's head, its reviewed commit on a branch off `main`, and the base commit. */
function repo() {
  const root = tempDir();
  git(root, "init", "-q", "-b", "main");
  const base = commit(root, "README.md");
  git(root, "switch", "-q", "-c", "feature");
  return { root, base, reviewed: commit(root, "src/a.ts") };
}

function body({ review, deviations = "none" }: { review?: string; deviations?: string } = {}): string {
  const line = review === undefined ? "" : `- Code review: ${review}\n`;
  return `## Summary\n\nRefs #5.\n\n## Deviations\n\n${deviations}\n\n## Test plan\n\n- \`pnpm check\`: pass\n${line}`;
}

/** The CLI run in `root` with the job's variables; one given as undefined is not set. */
function mergeReady(root: string, vars: Record<string, string | undefined>) {
  const { BODY: _body, BASE: _base, AUTHOR: _author, ...clean } = env;
  const run = spawnSync("node", [CLI], { cwd: root, env: { ...clean, ...vars }, encoding: "utf8" });
  return { status: run.status, stdout: run.stdout, stderr: run.stderr };
}

describe("scripts/merge-ready.mjs (#345)", () => {
  it("passes a reviewed PR with nothing changed since", () => {
    const { root, base, reviewed } = repo();
    expect(mergeReady(root, { BODY: body({ review: reviewed }), BASE: base, AUTHOR: "caelum29" })).toEqual({
      status: 0,
      stdout: `ok: review ${reviewed}, 0 Deviations decided\n`,
      stderr: "",
    });
  });

  it.each([
    ["a body without a Code review line", body()],
    ["an empty body, as CI passes for a PR with none", ""],
  ])("fails %s", (_label, text) => {
    const { root, base } = repo();
    expect(mergeReady(root, { BODY: text, BASE: base })).toEqual({
      status: 1,
      stdout: "",
      stderr:
        "This PR must not merge yet:\nno code review recorded: run the code-review skill and add `Code review: <sha>` to `## Test plan`\n",
    });
  });

  it("prints every reason, the file changed after the review and the undecided Deviation", () => {
    const { root, base, reviewed } = repo();
    commit(root, "scripts/late.mjs");
    const text = body({ review: reviewed, deviations: "- The cap is 50." });
    const result = mergeReady(root, { BODY: text, BASE: base });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(`scripts/late.mjs changed after the code review at ${reviewed}`);
    expect(result.stderr).toContain('"The cap is 50."');
  });

  it("passes when only Markdown changed after the review", () => {
    const { root, base, reviewed } = repo();
    commit(root, "docs/late.md");
    expect(mergeReady(root, { BODY: body({ review: reviewed }), BASE: base }).status).toBe(0);
  });

  it("does not count what a merge of the base brought after the review", () => {
    const { root, reviewed } = repo();
    git(root, "switch", "-q", "main");
    const base = commit(root, "src/other-pr.ts");
    git(root, "switch", "-q", "feature");
    git(root, "merge", "-q", "--no-edit", "main");
    expect(mergeReady(root, { BODY: body({ review: reviewed }), BASE: base }).status).toBe(0);
  });

  it("fails a reviewed commit that cannot be found, and says so", () => {
    const { root, base } = repo();
    const result = mergeReady(root, { BODY: body({ review: UNKNOWN_SHA }), BASE: base });
    expect([result.status, result.stderr]).toEqual([
      1,
      expect.stringContaining(`the reviewed commit ${UNKNOWN_SHA} was not found here`),
    ]);
  });

  it("passes a dependabot PR with a note, whatever its body says", () => {
    const { root, base } = repo();
    expect(mergeReady(root, { BODY: "Bumps x from 1 to 2.", BASE: base, AUTHOR: "dependabot[bot]" })).toEqual({
      status: 0,
      stdout: "ok: a dependabot PR, which needs no code review or Deviations\n",
      stderr: "",
    });
  });

  it("checks a PR by another bot", () => {
    const { root, base } = repo();
    expect(mergeReady(root, { BODY: "", BASE: base, AUTHOR: "renovate[bot]" }).status).toBe(1);
  });

  it.each([
    ["BODY", { BASE: "main" }],
    ["BASE", { BODY: "" }],
  ])("exits 2 with the usage when %s is not set", (_name, vars) => {
    expect(mergeReady(repo().root, vars)).toEqual({
      status: 2,
      stdout: "",
      stderr: expect.stringContaining("usage: BODY=<PR body> BASE=<ref>"),
    });
  });

  it("prints the other reasons too when git failed", () => {
    const { root, reviewed } = repo();
    const text = body({ review: reviewed, deviations: "- The cap is 50." });
    const result = mergeReady(root, { BODY: text, BASE: "nowhere" });
    expect([result.status, result.stderr]).toEqual([
      2,
      expect.stringMatching(/^merge-ready: git [\s\S]*The cap is 50/),
    ]);
  });

  it("exits 2 when git cannot list the commits since the review", () => {
    const { root, reviewed } = repo();
    const result = mergeReady(root, { BODY: body({ review: reviewed }), BASE: "nowhere" });
    expect([result.status, result.stdout, result.stderr]).toEqual([
      2,
      "",
      expect.stringMatching(/^merge-ready: git could not list the commits after the review: /),
    ]);
  });
});

const APP_CHECK = { labels: ["enhancement", "app-check"] };
const DONE = "Hand check by Artem 2026-12-21: done, search found the word and zoom fits the pane";
const SKIPPED = "Hand check by Artem 2026-12-21: skipped, no restart today; owed in #758";
const NO_HAND_CHECK = (closed: string) =>
  `This PR must not merge yet:\nthis body closes ${closed}, labelled \`app-check\`, and records no hand check: write one line, on its own, from a message of Artem's: \`Hand check by Artem <YYYY-MM-DD>: done, <what Artem saw, in his words>\` or \`Hand check by Artem <YYYY-MM-DD>: skipped, <reason>; owed in #<N>\`\n`;

/** The CLI on a reviewed PR whose body closes `closes` and holds `line`, with `gh` answering `issues`. */
function handCheck(issues: IssueAnswers, { closes = "Closes #474.", line = "" } = {}) {
  const { root, base, reviewed } = repo();
  const { PATH, FAKE_GH, FAKE_ISSUES } = ghEnv(issues);
  const text = `${body({ review: reviewed }).replace("Refs #5.", closes)}\n${line}\n`;
  const result = mergeReady(root, { BODY: text, BASE: base, PATH, FAKE_GH, FAKE_ISSUES });
  return { ...result, reviewed, calls: ghCalls() };
}

describe("scripts/merge-ready.mjs: the hand check of an app-check issue (#759)", () => {
  it("refuses a PR that closes an app-check issue with no line, naming the issue", () => {
    const result = handCheck({ 474: APP_CHECK });
    expect([result.status, result.stdout, result.stderr]).toEqual([1, "", NO_HAND_CHECK("#474")]);
  });

  it("names only the app-check issues among those closed", () => {
    const issues = { 474: APP_CHECK, 475: APP_CHECK, 5: { labels: ["hitl"] } };
    const result = handCheck(issues, { closes: "Closes #474, closes #5 and fixes #475." });
    expect([result.status, result.stderr]).toEqual([1, NO_HAND_CHECK("#474, #475")]);
  });

  it.each([
    ["a done line", DONE],
    ["a skipped line that names the issue that owes it", SKIPPED],
    ["a line in a bullet", `- ${DONE}`],
  ])("passes %s", (_label, line) => {
    const result = handCheck({ 474: APP_CHECK }, { line });
    expect([result.status, result.stdout]).toEqual([0, `ok: review ${result.reviewed}, 0 Deviations decided\n`]);
  });

  it.each([
    ["a skipped line with no issue", "Hand check by Artem 2026-12-21: skipped, no restart today"],
    ["a skipped line with no issue beside a done line", `${DONE}\nHand check by Artem 2026-12-21: skipped, zoom`],
    ["a skipped line with no reason", "Hand check by Artem 2026-12-21: skipped, ; owed in #758"],
    ["a done line with nothing seen", "Hand check by Artem 2026-12-21: done, "],
    ["a line with no date", "Hand check by Artem: done, all of it"],
    ["a line inside a sentence", `Still to write: ${DONE}`],
    ["a line in a code span", `\`${DONE}\``],
    ["a line in a code span over two lines", `\`the form is\n${DONE}\``],
    ["a line in a fenced block", `\`\`\`text\n${DONE}\n\`\`\``],
    ["a line in an HTML comment", `<!--\n${DONE}\n-->`],
  ])("refuses %s", (_label, line) => {
    const result = handCheck({ 474: APP_CHECK }, { line });
    expect([result.status, result.stderr]).toEqual([1, NO_HAND_CHECK("#474")]);
  });

  it("passes a PR that closes a hitl issue without app-check", () => {
    const result = handCheck({ 474: { labels: ["hitl"] } });
    expect([result.status, result.stderr, result.calls.length]).toEqual([0, "", 1]);
  });

  it.each([
    ["a Refs issue", "Refs #474."],
    ["an issue of another repository", "Closes o/r#474."],
  ])("looks up nothing for %s", (_label, closes) => {
    const result = handCheck({ 474: APP_CHECK }, { closes });
    expect([result.status, result.calls]).toEqual([0, []]);
  });

  it.each([
    ["fails", "fail", "error connecting to api.github.com"],
    ["does not answer in 5 s", "slow", "gh did not answer in 5 s"],
  ] as const)("fails with the reason when gh %s", { timeout: 20_000 }, (_label, answer, reason) => {
    const result = handCheck(answer, { line: DONE });
    expect([result.status, result.stdout, result.stderr]).toEqual([
      2,
      "",
      `merge-ready: the hand check was not checked: cannot read #474: ${reason}\n`,
    ]);
  });
});

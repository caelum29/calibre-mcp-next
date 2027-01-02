// mergeReadiness in process, so a mutation run sees it: merge-ready-cli.test.ts and guard-git-merge.test.ts
// run the same check through its two callers (#345). Git is real, on a throwaway clone and its bare origin.
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mergeReadiness } from "../../scripts/lib/merge-readiness.mjs";
import { mergeRecord } from "../../scripts/lib/pr-merge-check.mjs";
import { git, tempDir, write } from "../hooks/temp-repo.js";
import { ghCalls, ghEnv, type IssueAnswers } from "./issue-gh.js";

const UNKNOWN_SHA = "0123456789abcdef0123456789abcdef01234567";
const ORIGIN_MAIN = "refs/remotes/origin/main";

function commit(root: string, ...files: string[]): string {
  for (const file of files) write(root, file, `${file}\n`);
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", files.join(", "));
  return git(root, "rev-parse", "HEAD").trim();
}

/** A clone on a branch with one reviewed commit, and the bare origin it pushes to. */
function repo() {
  const base = tempDir();
  const root = join(base, "work");
  git(base, "init", "-q", "--bare", "-b", "main", "origin.git");
  git(base, "clone", "-q", "origin.git", "work");
  git(root, "switch", "-q", "-c", "main");
  commit(root, "README.md");
  git(root, "push", "-q", "-u", "origin", "main");
  git(root, "switch", "-q", "-c", "feature");
  return { base, root, reviewed: commit(root, "src/a.ts") };
}

const bodyFor = (review: string) => `## Deviations\n\nnone\n\n## Test plan\n\n- Code review: ${review}\n`;
const changedAt = (file: string, sha: string) =>
  `${file} changed after the code review at ${sha}: run the code-review skill on ${sha}..HEAD and update the \`Code review:\` line`;

describe("mergeReadiness (#345)", () => {
  it("has no problem when nothing changed after the review", () => {
    const { root, reviewed } = repo();
    const ready = mergeReadiness({ body: bodyFor(reviewed), head: "HEAD", base: ORIGIN_MAIN, cwd: root });
    expect(ready).toEqual({ problems: [], gitFailed: false });
  });

  it("asks git nothing without a Code review line", () => {
    const ready = mergeReadiness({ body: "", head: UNKNOWN_SHA, base: "nowhere", cwd: tempDir() });
    expect(ready).toEqual({ problems: [expect.stringContaining("no code review recorded")], gitFailed: false });
  });

  it("names the first file of the latest commit after the review", () => {
    const { root, reviewed } = repo();
    commit(root, "scripts/early.mjs");
    commit(root, "docs/x.md", "test/b.test.ts", "vitest.config.ts");
    const ready = mergeReadiness({ body: bodyFor(reviewed), head: "HEAD", base: ORIGIN_MAIN, cwd: root });
    expect(ready).toEqual({ problems: [changedAt("test/b.test.ts", reviewed)], gitFailed: false });
  });

  it("names the old path of a file renamed to Markdown after the review", () => {
    const { root, reviewed } = repo();
    git(root, "mv", "src/a.ts", "a.md");
    git(root, "commit", "-q", "-m", "move");
    const ready = mergeReadiness({ body: bodyFor(reviewed), head: "HEAD", base: ORIGIN_MAIN, cwd: root });
    expect(ready.problems).toEqual([changedAt("src/a.ts", reviewed)]);
  });

  it("leaves out what a merge of the base brought, once the base is fetched", () => {
    const { base, root, reviewed } = repo();
    git(root, "push", "-q", "origin", "feature");
    const other = join(base, "other");
    git(base, "clone", "-q", "origin.git", "other");
    commit(other, "src/other-pr.ts");
    git(other, "push", "-q", "origin", "main");
    git(other, "switch", "-q", "feature");
    git(other, "merge", "-q", "--no-edit", "main");
    git(other, "push", "-q", "origin", "feature");
    const head = git(other, "rev-parse", "HEAD").trim();
    const input = { body: bodyFor(reviewed), head, base: ORIGIN_MAIN, cwd: root };
    expect(mergeReadiness(input).problems).toEqual([changedAt("src/other-pr.ts", reviewed)]);
    expect(mergeReadiness({ ...input, refresh: "main" })).toEqual({ problems: [], gitFailed: false });
  });

  it("says git failed for a head it cannot find", () => {
    const { root, reviewed } = repo();
    const ready = mergeReadiness({ body: bodyFor(reviewed), head: UNKNOWN_SHA, base: ORIGIN_MAIN, cwd: root });
    expect(ready).toEqual({
      problems: [`the PR's head ${UNKNOWN_SHA} was not found here, even after a fetch`],
      gitFailed: true,
    });
  });

  it("says git failed for a base it cannot find, with git's message", () => {
    const { root, reviewed } = repo();
    const ready = mergeReadiness({ body: bodyFor(reviewed), head: "HEAD", base: "nowhere", cwd: root });
    expect(ready).toEqual({
      problems: [expect.stringMatching(/^git could not list the commits after the review: fatal: .*[^\n]$/)],
      gitFailed: true,
    });
  });

  it("holds a reviewed commit it cannot find against the body, beside the undecided Deviation", () => {
    const { root } = repo();
    const body = bodyFor(UNKNOWN_SHA).replace("none", "- The cap is 50.");
    const ready = mergeReadiness({ body, head: "HEAD", base: ORIGIN_MAIN, cwd: root });
    expect(ready).toEqual({
      problems: [
        `the reviewed commit ${UNKNOWN_SHA} was not found here, even after a fetch: run the code-review skill again and update the \`Code review:\` line`,
        expect.stringContaining('"The cap is 50."'),
      ],
      gitFailed: false,
    });
  });
});

it("mergeRecord names the review and counts the Deviations (#345)", () => {
  const body = bodyFor("917d650").replace("none", "- One.\n- Two.");
  expect(mergeRecord(body)).toBe("review 917d650, 2 Deviations decided");
});

/** mergeReadiness of a reviewed body that closes #474 and #475 and holds `line`, with `gh` answering `issues`. */
function closing(issues: IssueAnswers, line = "") {
  const { root, reviewed } = repo();
  for (const [name, value] of Object.entries(ghEnv(issues))) {
    if (name === "PATH" || name.startsWith("FAKE_")) vi.stubEnv(name, value);
  }
  const body = `Closes #474, closes #475.\n\n${bodyFor(reviewed)}${line}\n`;
  return mergeReadiness({ body, head: "HEAD", base: ORIGIN_MAIN, cwd: root });
}

describe("mergeReadiness: the hand check of the issues a body closes (#759)", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  const ISSUES = { 474: { labels: ["hitl", "app-check"] }, 475: { labels: ["app-check"] } };
  const REFUSAL =
    "this body closes #474, #475, labelled `app-check`, and records no hand check: write one line, on its own, from a message of Artem's: `Hand check by Artem <YYYY-MM-DD>: done, <what Artem saw, in his words>` or `Hand check by Artem <YYYY-MM-DD>: skipped, <reason>; owed in #<N>`";

  it("names each app-check issue and the two forms", () => {
    expect(closing(ISSUES)).toEqual({ problems: [REFUSAL], gitFailed: false });
  });

  it("reads each closed issue of this repository through the API", () => {
    closing(ISSUES);
    expect(ghCalls().slice(-2)).toEqual(
      [474, 475].map((number) => `api repos/caelum29/calibre-mcp-next/issues/${number}`),
    );
  });

  it("has no problem with a recorded line, CRLF ends included", () => {
    const line = "Seen today.\r\nHand check by Artem 2026-12-21: done, all of it";
    expect(closing(ISSUES, line)).toEqual({ problems: [], gitFailed: false });
  });

  it("asks for no line when no closed issue is labelled app-check", () => {
    expect(closing({ 474: { labels: ["hitl"] }, 475: null })).toEqual({ problems: [], gitFailed: false });
  });

  it("says which issue it could not read, and keeps what it read before", () => {
    expect(closing({ 474: { labels: ["app-check"] } })).toEqual({
      problems: [REFUSAL.replace("#474, #475", "#474")],
      gitFailed: false,
      unread: "the hand check was not checked: cannot read #475: error connecting to api.github.com",
    });
  });

  it("holds a skipped line with no issue against a body that has a done line too", () => {
    const line = "Hand check by Artem 2026-12-21: done, search\nHand check by Artem 2026-12-21: skipped, zoom";
    expect(closing(ISSUES, line).problems).toEqual([REFUSAL]);
  });

  it("reads no line below an HTML comment that nothing closes, which GitHub hides", () => {
    const line = "<!--\nHand check by Artem 2026-12-21: done, all of it";
    expect(closing(ISSUES, line).problems).toEqual([REFUSAL]);
  });
});

/** closing() with the brake lookup failing when `fails`, and the calls `gh` got after it read the issues. */
function braked(issues: IssueAnswers, { line = "", fails = false } = {}) {
  vi.stubEnv("FAKE_BRAKE", fails ? "fail" : "answer");
  ghCalls();
  return { ready: closing(issues, line), calls: ghCalls().slice(2) };
}

describe("mergeReadiness: the brake on delegated tickets (#1010)", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  const LOOKUP =
    "issue list --repo caelum29/calibre-mcp-next --label delegation-stopped --state all --limit 1 --json number";
  const ONE = { 474: { labels: ["hitl"] }, 475: { labels: ["delegated"] } };
  const NONE = { 474: { labels: ["hitl"] }, 475: null };
  const BRAKE = { 1013: { labels: ["delegation-stopped"] } };
  const ON =
    "the brake on delegated tickets is on (ADR-0068): #1013 has the label `delegation-stopped`, so no delegated PR merges until Artem says to go on";
  const APPROVED = "## Frozen-test exception\n\n- a.test.ts: x. Approved by delegation 2027-01-10: kind 2 a typo";

  it("refuses a PR that closes one delegated issue among others", () => {
    expect(braked({ ...ONE, ...BRAKE })).toEqual({ ready: { problems: [ON], gitFailed: false }, calls: [LOOKUP] });
  });

  it("refuses a PR that only holds a delegation line", () => {
    expect(braked({ ...NONE, ...BRAKE }, { line: APPROVED }).ready.problems).toEqual([ON]);
  });

  it("has no problem while it is off", () => {
    expect(braked(ONE)).toEqual({ ready: { problems: [], gitFailed: false }, calls: [LOOKUP] });
  });

  it("refuses when it cannot be read", () => {
    expect(braked(ONE, { fails: true }).ready.problems).toEqual([
      "the brake on delegated tickets could not be read (ADR-0068): error connecting to api.github.com",
    ]);
  });

  it("makes no lookup for any other PR", () => {
    expect(braked({ ...NONE, ...BRAKE })).toEqual({ ready: { problems: [], gitFailed: false }, calls: [] });
  });
});

/** The problems of a reviewed body with a decision by delegation that names issue 474 as `closes` writes it. */
function delegatedDecision(closes: string) {
  const { root, reviewed } = repo();
  for (const [name, value] of Object.entries(ghEnv({ 474: { labels: ["delegated"] } }))) {
    if (name === "PATH" || name.startsWith("FAKE_")) vi.stubEnv(name, value);
  }
  const item = "- The cap is 50. Decided by delegation 2027-01-10: (a) 50; reviewer: the ticket says so";
  const body = `${bodyFor(reviewed).replace("none", item)}\n${closes}\n`;
  return mergeReadiness({ body, head: "HEAD", base: ORIGIN_MAIN, cwd: root }).problems;
}

describe("mergeReadiness: which closing line lets a delegation line count (#1010)", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("is one GitHub reads", () => {
    expect(delegatedDecision("Closes #474.")).toEqual([]);
  });

  it.each([
    ["in a comment", "<!-- Closes #474 -->"],
    ["in a comment never closed", "<!-- Closes #474"],
    ["in a code span", "`Closes #474`"],
  ])("is not one %s", (_label, closes) => {
    expect(delegatedDecision(closes)).toEqual([expect.stringContaining("because the body closes no issue")]);
  });
});

const OPEN_RUN = "Open tier: PASS, every verdict as frozen: 1 of 13 Golden figures clean, 3 of 3 negative pages empty";
const LOCAL_RUN = "Local tier: 4 of 34 Golden figures clean, before 4 of 34: 0 worse and 0 better";
const LOCAL_TABLE = "| n | Book | Figure | before | after | change |\n| --- | --- | --- | --- | --- | --- |\n| 1 | x |";
const GOLDEN_RUN = `## Figures golden set\n\n${OPEN_RUN}\n\n${LOCAL_RUN}\n\n${LOCAL_TABLE}\n`;
const lacks = (what: string, file = "src/domain/figures/captions.ts") =>
  `${file} is Figures code, and the body has no ${what}: run \`pnpm figures:golden\` on the Mac with FIGURES_LOCAL_TIER set and paste what it prints, outside a code block`;
const NO_OPEN = lacks("`Open tier: PASS` line under `## Figures golden set`");
const NO_LOCAL = lacks("`Local tier:` line with its table under `## Figures golden set`");

/** The problems of a reviewed PR that changes `file` and holds `run` in its body. */
function changing(file: string, run = "") {
  const { root } = repo();
  const body = `${bodyFor(commit(root, file))}\n${run}`;
  return mergeReadiness({ body, head: "HEAD", base: ORIGIN_MAIN, cwd: root });
}

describe("mergeReadiness: the golden run of a PR that changes Figures code (#964)", () => {
  it("refuses a body without the run", () => {
    expect(changing("src/domain/figures/captions.ts")).toEqual({ problems: [NO_OPEN, NO_LOCAL], gitFailed: false });
  });

  it("has no problem with the open tier's result and the local table", () => {
    expect(changing("src/domain/figures/captions.ts", GOLDEN_RUN).problems).toEqual([]);
  });

  it.each([
    "src/figures.module.ts",
    "src/app/list-figures.ts",
    "src/app/ports/figure-source.ts",
    "src/tools/figures/get-figures.tool.ts",
  ])("counts %s as Figures code", (file) => {
    expect(changing(file).problems).toHaveLength(2);
  });

  it.each(["src/app/configure.ts", "test/domain/figures/captions.test.ts", "docs/figures.md", "scripts/figures.mts"])(
    "asks for nothing when a PR changes %s",
    (file) => {
      expect(changing(file).problems).toEqual([]);
    },
  );

  it.each([
    ["was skipped", "Open tier: skipped: no book file of Test library 10 at /x.pdf"],
    ["failed", "Open tier: FAIL, 1 worse and 0 better: 0 of 13 Golden figures clean, 3 of 3 negative pages empty"],
  ])("refuses an open tier that %s", (_label, line) => {
    expect(changing("src/domain/figures/captions.ts", GOLDEN_RUN.replace(OPEN_RUN, line)).problems).toEqual([NO_OPEN]);
  });

  it.each([
    ["was skipped", GOLDEN_RUN.replace(LOCAL_RUN, "Local tier: skipped: no book file of Magazines 28 at /x.pdf")],
    ["lost its table", GOLDEN_RUN.replace(LOCAL_TABLE, "")],
  ])("refuses a local tier that %s", (_label, run) => {
    expect(changing("src/domain/figures/captions.ts", run).problems).toEqual([NO_LOCAL]);
  });

  it("reads no run in a code block or in another section", () => {
    const elsewhere = `\`\`\`text\n${GOLDEN_RUN}\`\`\`\n\n${GOLDEN_RUN.replace("golden set", "notes")}`;
    expect(changing("src/domain/figures/captions.ts", elsewhere).problems).toEqual([NO_OPEN, NO_LOCAL]);
  });

  it("counts a file changed before the code review, and one the PR removed", () => {
    const { root } = repo();
    commit(root, "src/domain/figures/captions.ts");
    git(root, "push", "-q", "origin", "HEAD:main");
    git(root, "fetch", "-q");
    git(root, "rm", "-q", "src/domain/figures/captions.ts");
    git(root, "commit", "-q", "-m", "remove");
    const body = bodyFor(commit(root, "src/b.ts"));
    expect(mergeReadiness({ body, head: "HEAD", base: ORIGIN_MAIN, cwd: root }).problems).toEqual([NO_OPEN, NO_LOCAL]);
  });

  it("leaves out Figures code that only the base changed", () => {
    const { root, reviewed } = repo();
    git(root, "switch", "-q", "main");
    commit(root, "src/domain/figures/captions.ts");
    git(root, "push", "-q", "origin", "main");
    git(root, "switch", "-q", "feature");
    expect(mergeReadiness({ body: bodyFor(reviewed), head: "HEAD", base: ORIGIN_MAIN, cwd: root }).problems).toEqual(
      [],
    );
  });

  it("asks for it beside a review that does not cover the head", () => {
    const { root, reviewed } = repo();
    commit(root, "src/domain/figures/captions.ts");
    expect(mergeReadiness({ body: bodyFor(reviewed), head: "HEAD", base: ORIGIN_MAIN, cwd: root }).problems).toEqual([
      changedAt("src/domain/figures/captions.ts", reviewed),
      NO_OPEN,
      NO_LOCAL,
    ]);
  });

  it("says git failed for a base with no history in common, whose files it cannot compare", () => {
    const { root, reviewed } = repo();
    git(root, "switch", "-q", "--orphan", "elsewhere");
    const base = commit(root, "other.md");
    git(root, "switch", "-q", "feature");
    expect(mergeReadiness({ body: bodyFor(reviewed), head: "HEAD", base, cwd: root })).toEqual({
      problems: [expect.stringMatching(/^git could not list the files the PR changes: fatal: .*no merge base$/)],
      gitFailed: true,
    });
  });
});

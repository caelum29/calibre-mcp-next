// mergeReadiness in process, so a mutation run sees it: merge-ready-cli.test.ts and guard-git-merge.test.ts
// run the same check through its two callers (#345). Git is real, on a throwaway clone and its bare origin.
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { mergeReadiness } from "../../scripts/lib/merge-readiness.mjs";
import { mergeRecord } from "../../scripts/lib/pr-merge-check.mjs";
import { git, tempDir, write } from "../hooks/temp-repo.js";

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
    expect(ready).toMatchObject({ problems: [], gitFailed: false });
  });

  it("reports every file the PR changes against its base, for the merge policy (ADR-0048)", () => {
    const { root, reviewed } = repo();
    const ready = mergeReadiness({ body: bodyFor(reviewed), head: "HEAD", base: ORIGIN_MAIN, cwd: root });
    expect(ready.prFiles).toEqual(["src/a.ts"]);
  });

  it("lets undecided Deviations through when the PR changes soft paths only (ADR-0048)", () => {
    const { root, reviewed } = repo();
    const body = `## Deviations\n\n- a limit\n\n## Test plan\n\n- Code review: ${reviewed}\n`;
    expect(mergeReadiness({ body, head: "HEAD", base: ORIGIN_MAIN, cwd: root }).problems).toEqual([]);
  });

  it("keeps undecided Deviations Artem's when the PR changes a hard path (ADR-0048)", () => {
    const { root } = repo();
    const reviewed = commit(root, "pnpm-lock.yaml");
    const body = `## Deviations\n\n- a limit\n\n## Test plan\n\n- Code review: ${reviewed}\n`;
    const { problems } = mergeReadiness({ body, head: "HEAD", base: ORIGIN_MAIN, cwd: root });
    expect(problems).toEqual([expect.stringContaining("no `Decided by Artem")]);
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
    expect(ready).toMatchObject({ problems: [changedAt("test/b.test.ts", reviewed)], gitFailed: false });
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
    expect(mergeReadiness({ ...input, refresh: "main" })).toMatchObject({ problems: [], gitFailed: false });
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

// The CLI of the required `merge-ready` CI job: guard-git's merge check on every PR, so a merge with the
// GitHub button or from a cloud thread is held too (#345). Git is real, on a throwaway repository.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { env, git, tempDir, write } from "../hooks/temp-repo.js";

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

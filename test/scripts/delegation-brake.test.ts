// The brake on delegated tickets (ADR-0068, #1010): while any issue has the label `delegation-stopped`, the
// merge-ready CI job and the guard-git hook refuse a PR that closes a `delegated` issue or holds a
// delegation line. Both run as real processes on a throwaway repository, with a stand-in `gh`.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { env, git, tempDir, write } from "../hooks/temp-repo.js";
import { ghCalls, ghEnv, type IssueAnswers } from "./issue-gh.js";

const CLI = join(import.meta.dirname, "../../scripts/merge-ready.mjs");
const HOOK = join(import.meta.dirname, "../../.claude/hooks/guard-git.mjs");
const DELEGATED = { 983: { labels: ["delegated"] } };
const ORDINARY = { 983: { labels: ["enhancement"] } };
const BRAKE = { 1013: { labels: ["delegation-stopped"] } };
const DECIDED = "- The cap is 50. Decided by delegation 2027-01-10: (a) keep 50; reviewer: the ticket says so";
const APPROVED = "## Frozen-test exception\n\n- a.test.ts: x. Approved by delegation 2027-01-10: kind 2 a typo\n";
const BRAKE_CALL =
  "issue list --repo caelum29/calibre-mcp-next --label delegation-stopped --state all --limit 1 --json number";
const ON = "the brake on delegated tickets is on (ADR-0068): #1013 has the label `delegation-stopped`";
const UNREAD = "the brake on delegated tickets could not be read (ADR-0068): error connecting to api.github.com";

interface Pr {
  issues: IssueAnswers;
  deviations?: string;
  closes?: string;
  extra?: string;
  brakeFails?: boolean;
}

/** The reviewed head of a PR on a throwaway branch, its body, and the environment that answers for `gh`. */
function prepared({ issues, deviations = "none", closes = "Closes #983.", extra = "", brakeFails = false }: Pr) {
  const root = tempDir();
  git(root, "init", "-q", "-b", "feature");
  write(root, "src/a.ts", "a\n");
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "a");
  git(root, "update-ref", "refs/remotes/origin/main", "HEAD");
  const head = git(root, "rev-parse", "HEAD").trim();
  const body = `${closes}\n\n## Deviations\n\n${deviations}\n\n## Test plan\n\n- Code review: ${head}\n\n${extra}`;
  const { PATH, FAKE_GH, FAKE_ISSUES } = ghEnv(issues);
  const vars = { ...env, PATH, FAKE_GH, FAKE_ISSUES, FAKE_BRAKE: brakeFails ? "fail" : "answer" };
  return { root, head, body, vars };
}

/** The merge-ready script, as its CI job runs it. */
function mergeReady(pr: Pr) {
  const { root, head, body, vars } = prepared(pr);
  const run = spawnSync("node", [CLI], { cwd: root, env: { ...vars, BODY: body, BASE: head }, encoding: "utf8" });
  return { status: run.status, stderr: run.stderr, calls: ghCalls() };
}

/** The guard-git hook on `gh pr merge 7`. */
function guardGit(pr: Pr) {
  const { root, head, body, vars } = prepared(pr);
  const run = spawnSync("node", [HOOK], {
    cwd: root,
    input: JSON.stringify({ tool_input: { command: "gh pr merge 7 --squash" }, cwd: root }),
    env: { ...vars, FAKE_PR: JSON.stringify({ number: 7, body, headRefOid: head }) },
    encoding: "utf8",
  });
  // the PR itself is read first
  return { status: run.status, stdout: run.stdout, stderr: run.stderr, calls: ghCalls().slice(1) };
}

const CALLERS = [
  ["merge-ready", mergeReady, 1],
  ["guard-git", guardGit, 2],
] as const;

describe.each(CALLERS)("%s: the brake on delegated tickets (#1010)", (_name, run, refused) => {
  it.each([
    ["closes a delegated issue, with no Deviation", { issues: { ...DELEGATED, ...BRAKE } }],
    ["holds a decision by delegation", { issues: { ...DELEGATED, ...BRAKE }, deviations: DECIDED }],
    ["holds an approval by delegation", { issues: { ...ORDINARY, ...BRAKE }, extra: APPROVED }],
  ])("refuses a PR that %s while it is on", (_label, pr) => {
    expect(run(pr)).toMatchObject({ status: refused, stderr: expect.stringContaining(ON) });
  });

  it("refuses such a PR when the brake cannot be read", () => {
    const result = run({ issues: DELEGATED, brakeFails: true });
    expect(result).toMatchObject({ status: refused, stderr: expect.stringContaining(UNREAD) });
  });

  it("passes a delegated PR while it is off, with one lookup", () => {
    const result = run({ issues: DELEGATED, deviations: DECIDED });
    expect([result.status, result.calls]).toEqual([0, [expect.stringMatching(/issues\/983$/), BRAKE_CALL]]);
  });

  it.each([
    ["closes an ordinary issue", { issues: { ...ORDINARY, ...BRAKE } }, 1],
    ["closes none", { issues: BRAKE, closes: "Refs #983." }, 0],
    ["quotes the form in a code span", { issues: BRAKE, closes: `Refs #983. \`${DECIDED}\`` }, 0],
  ])("passes a PR that %s while it is on, with no lookup", (_label, pr, reads) => {
    const result = run(pr);
    expect([result.status, result.calls.length]).toEqual([0, reads]);
  });

  it("refuses a PR with a delegation line that closes an issue without the label", () => {
    const result = run({ issues: ORDINARY, deviations: DECIDED });
    expect(result).toMatchObject({
      status: refused,
      stderr: expect.stringContaining("because #983 has no label `delegated`"),
    });
  });
});

describe("guard-git: a closed issue that cannot be read (#1010)", () => {
  const REASON = "cannot read #983: error connecting to api.github.com";

  it("refuses a PR with a decision by delegation, and says so once", () => {
    const { status, stderr } = guardGit({ issues: "fail", deviations: DECIDED });
    expect([status, stderr.split(REASON).length - 1]).toEqual([2, 1]);
  });

  it("refuses a PR with an approval by delegation", () => {
    const { status, stderr } = guardGit({ issues: "fail", extra: APPROVED });
    expect([status, stderr]).toEqual([2, expect.stringContaining(`delegation line cannot be checked: ${REASON}`)]);
  });

  it("lets a PR with no delegation line through with the note, as before", () => {
    const { status, stdout } = guardGit({ issues: "fail" });
    expect([status, stdout]).toEqual([0, expect.stringContaining(`the hand check was not checked: ${REASON}`)]);
  });
});

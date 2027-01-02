// `pnpm frozen:check` guards the eval's Baseline files: a branch that changes one fails unless the PR body
// has a "## Baseline re-freeze" section with the reason (ADR-0057).
import { spawnSync } from "node:child_process";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { frozenCheck } from "../../scripts/lib/frozen-check.mjs";
import { env, git, tempDir, write } from "../hooks/temp-repo.js";

const SCRIPT = join(import.meta.dirname, "../../scripts/frozen-check.mjs");
const BASELINE = "test/eval/retrieval/baseline/hash.json";
const ASK = 'Add a "## Baseline re-freeze" section to the PR body with the reason (ADR-0057).';

/** A repository with a Baseline file on `main` and a branch `feature` on top of it. */
function repo(): string {
  const root = tempDir();
  git(root, "init", "-q", "-b", "main");
  write(root, BASELINE, "[1]\n");
  write(root, "test/eval/retrieval/queries.json", "[]\n");
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "chore: start");
  git(root, "checkout", "-q", "-b", "feature");
  return root;
}

function commit(root: string, message = "feat(semantic): rank"): void {
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", message);
}

/** A branch that changed the Baseline. */
function refrozen(): string {
  const root = repo();
  write(root, BASELINE, "[2]\n");
  commit(root);
  return root;
}

const check = (root: string, body?: string) => frozenCheck({ cwd: root, base: "main", body });

function cli(root: string, body?: string) {
  if (body !== undefined) write(root, "../body.md", body);
  const args = body === undefined ? [] : ["--pr-body", "../body.md"];
  const run = spawnSync("node", [SCRIPT, "--base", "main", ...args], { cwd: root, env, encoding: "utf8" });
  return { status: run.status, lines: run.stdout.trim().split("\n") };
}

describe("pnpm frozen:check on a changed Baseline file", () => {
  it("exits 1 without the section and names the file", () => {
    const result = cli(refrozen());
    expect(result.status).toBe(1);
    expect(result.lines).toContain(BASELINE);
    expect(result.lines).toContain(`frozen-check: 1 Baseline file changed. ${ASK}`);
  });

  it("passes with a reason in the section", () => {
    const body = "## Baseline re-freeze\n\nThe stems changed, and with them 3 lists.\n";
    expect(check(refrozen(), body).code).toBe(0);
  });

  it.each([
    ["an empty section", "## Baseline re-freeze\n\n## Summary\n\nx\n"],
    ["a section that says none", "## Baseline re-freeze\n\nnone\n"],
    ["a reason inside an HTML comment", "## Baseline re-freeze\n\n<!-- why -->\n"],
    ["a body without the section", "## Summary\n\nThe stems changed.\n"],
  ])("fails on %s", (_label, body) => {
    expect(check(refrozen(), body).code).toBe(1);
  });

  it("fails on a removed Baseline file", () => {
    const root = repo();
    rmSync(join(root, BASELINE));
    commit(root);
    expect(check(root).code).toBe(1);
  });

  it("fails on an added Baseline file", () => {
    const root = repo();
    write(root, "test/eval/retrieval/baseline/new.json", "[]\n");
    commit(root);
    expect(check(root).code).toBe(1);
  });

  it("leaves a change beside the Baseline alone", () => {
    const root = repo();
    write(root, "test/eval/retrieval/queries.json", "[1]\n");
    commit(root);
    expect(check(root).code).toBe(0);
  });

  it("still reports a changed RED line when the section explains the Baseline", () => {
    const root = refrozen();
    write(root, "test/a.test.ts", "expect(a).toBe(1);\n");
    commit(root, "test(read): failing test for #7");
    write(root, "test/a.test.ts", "expect(a).toBe(2);\n");
    commit(root);
    const result = check(root, "## Baseline re-freeze\n\nThe stems changed.\n");
    expect(result.code).toBe(1);
    expect(result.report).toContain("test/a.test.ts:1 (RED ");
  });
});

describe("the report on changed Baseline files", () => {
  it("lists each file and says how many there are", () => {
    const root = refrozen();
    write(root, "test/eval/retrieval/baseline/new.json", "[]\n");
    commit(root);
    expect(check(root).report?.split("\n").slice(-3)).toEqual([
      BASELINE,
      "test/eval/retrieval/baseline/new.json",
      `frozen-check: 2 Baseline files changed. ${ASK}`,
    ]);
  });

  it("says that the section explains the change", () => {
    const { report } = check(refrozen(), "## Baseline re-freeze\n\nThe stems changed.\n");
    expect(report?.split("\n").at(-1)).toBe(
      `frozen-check: 1 Baseline file changed, explained by the PR body's "## Baseline re-freeze" section`,
    );
  });

  it("does not take an indented none for a reason", () => {
    expect(check(refrozen(), "## Baseline re-freeze\n\n  none  \n").code).toBe(1);
  });

  it("leaves the Baselines to the PR in the hook's check of the staged files", () => {
    const result = frozenCheck({ cwd: refrozen(), base: "main", against: "index" });
    expect(result.code).toBe(0);
    expect(result.report).not.toContain("Baseline");
  });
});

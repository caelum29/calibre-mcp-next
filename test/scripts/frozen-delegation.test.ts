// A reviewer may approve a changed RED line for Artem in a ticket labelled `delegated` (ADR-0068, #1010):
// kinds 1 to 3 only, and never for a file whose tests the branch turns off. Git is real, on a throwaway
// repository; a stand-in `gh` answers for the closed issues.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { ClosedIssues } from "../../scripts/lib/delegation.mjs";
import { frozenCheck } from "../../scripts/lib/frozen-check.mjs";
import { holdsDelegatedApproval } from "../../scripts/lib/frozen-check.mjs";
import { checkPrBody } from "../../scripts/lib/pr-body-check.mjs";
import { env, git, tempDir, write } from "../hooks/temp-repo.js";
import { ghCalls, ghEnv, type IssueAnswers } from "./issue-gh.js";

const SCRIPT = join(import.meta.dirname, "../../scripts/frozen-check.mjs");
const RED = 'it("a", () => {\n  expect(a()).toBe(1);\n});\n';
const BY_ARTEM = "Approved by Artem 2027-01-10: kind 4 the limit is now 2";
const byDelegation = (words: string) => `Approved by delegation 2027-01-10: ${words}`;
const KIND_2 = byDelegation("kind 2 the RED guessed the count");

const closing = (...labels: string[]): ClosedIssues => ({
  issues: [{ number: 983, labels: labels.map((name) => ({ name })) }],
});
const LABELLED = closing("enhancement", "delegated");

/** A branch off `main` whose RED commit adds test/a.test.ts, which a later commit rewrites to `text`. */
function branch(text: string): string {
  const root = tempDir();
  git(root, "init", "-q", "-b", "main");
  write(root, "README.md", "start\n");
  write(root, "test/old.test.ts", 'it.skip("old", () => {});\n');
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "chore: start");
  git(root, "checkout", "-q", "-b", "feature");
  write(root, "test/a.test.ts", RED);
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "test(read): failing test for #983");
  write(root, "test/a.test.ts", text);
  git(root, "commit", "-q", "-am", "feat(read): a");
  return root;
}

const CHANGED = RED.replace("toBe(1)", "toBe(2)");
const body = (approval: string) =>
  `Closes #983.\n\n## Frozen-test exception\n\n- test/a.test.ts: the count.\n  ${approval}\n`;

const check = (approval: string, closed?: ClosedIssues, text = CHANGED) =>
  frozenCheck({ cwd: branch(text), base: "main", body: body(approval), closed });

describe("frozenCheck: an approval by delegation (#1010)", () => {
  it.each(["kind 1 moved word for word", "kind 2 the RED guessed the count", "kind 3: the fake took another port"])(
    "passes %j when every closed issue is labelled",
    (words) => {
      expect(check(byDelegation(words), LABELLED).code).toBe(0);
    },
  );

  it.each([
    ["the closed issue has no label", closing("enhancement"), "#983 has no label `delegated`"],
    ["the body closes no issue", { issues: [] }, "the body closes no issue of this repository"],
    [
      "a closed issue could not be read",
      { issues: [], failed: "cannot read #983: offline" },
      "cannot read #983: offline",
    ],
  ])("refuses kind 2 when %s, and says why", (_label, closed, reason) => {
    const { code, report } = check(KIND_2, closed);
    expect(code).toBe(1);
    expect(report).toContain("has no approval with a kind for test/a.test.ts: ask Artem and write `Approved by Artem");
    expect(report).toContain(`The approval by delegation of test/a.test.ts does not count: ${reason}.`);
  });

  it("refuses kind 2 without the closed issues, as before", () => {
    const { code, report } = check(KIND_2);
    expect([code, report]).toEqual([1, expect.stringContaining("has no approval with a kind for test/a.test.ts")]);
  });

  it.each([
    ["alone", byDelegation("kind 4 the limit is now 2")],
    ["beside a kind 2", `${KIND_2}\n  ${byDelegation("kind 4 the limit is now 2")}`],
    ["beside Artem's approval of an earlier change", `${BY_ARTEM}\n  ${byDelegation("kind 4 the limit is now 3")}`],
  ])("refuses kind 4 %s, naming Artem", (_label, approval) => {
    const { code, report } = check(approval, LABELLED);
    expect(code).toBe(1);
    expect(report).toContain(
      "The approval by delegation of test/a.test.ts does not count: only Artem approves kind 4, a changed meaning of the acceptance criterion.",
    );
  });

  it.each([
    ["no reason", byDelegation("kind 2")],
    ["a range of kinds", byDelegation("kind 2-3 x")],
    ["no colon after the date", "Approved by delegation 2027-01-10 kind 2 x"],
    ["a pending line beside it", `${KIND_2}\n  Pending Artem: the helper`],
    ["the form only in a code span", `\`${KIND_2}\``],
  ])("refuses an item with %s", (_label, approval) => {
    expect(check(approval, LABELLED).code).toBe(1);
  });

  it.each([1, 2, 3, 4])("still counts Artem's approval of kind %i in a delegated PR", (kind) => {
    expect(check(`Approved by Artem 2027-01-10: kind ${kind}`, LABELLED).code).toBe(0);
  });
});

describe("frozenCheck: a test the branch turns off (#1010)", () => {
  it.each([
    ["it.skip", CHANGED.replace("it(", "it.skip("), "it.skip("],
    ["describe.only", `describe.only("x", () => {\n${CHANGED}});\n`, "describe.only("],
    ["it.todo", `${CHANGED}it.todo("b");\n`, "it.todo("],
    ['it["skip"]', CHANGED.replace("it(", 'it["skip"]('), 'it["skip"]('],
    ["a .skip on its own line", CHANGED.replace("it(", "it\n  .skip("), ".skip("],
  ])("refuses a file with only a delegated approval when it adds %s", (_label, text, added) => {
    const { code, report } = check(KIND_2, LABELLED, text);
    expect(code).toBe(1);
    expect(report).toContain(
      "The approval by delegation of test/a.test.ts does not count: only Artem approves a test turned off, and the branch adds",
    );
    expect(report).toContain(added);
  });

  it("passes it with Artem's approval beside the delegated one", () => {
    const approval = `${KIND_2}\n  Approved by Artem 2027-01-10: kind 3`;
    expect(check(approval, LABELLED, CHANGED.replace("it(", "it.skip(")).code).toBe(0);
  });

  it.each([
    ["a condition", CHANGED.replace("it(", "it.skipIf(CI)(")],
    ["a word that holds one", `${CHANGED}list.skipped();\n`],
  ])("passes a file that adds %s", (_label, text) => {
    expect(check(KIND_2, LABELLED, text).code).toBe(0);
  });

  it("does not count what the base already turned off, or another file's", () => {
    const root = branch(CHANGED);
    write(root, "test/b.test.ts", 'it.skip("b", () => {});\n');
    git(root, "add", "-A");
    git(root, "mv", "test/old.test.ts", "test/moved.test.ts");
    git(root, "commit", "-q", "-m", "test: b");
    expect(frozenCheck({ cwd: root, base: "main", body: body(KIND_2), closed: LABELLED }).code).toBe(0);
  });
});

/** `pnpm frozen:check` on a changed RED line with `gh` answering `issues`; no body file without `text`. */
function cli(issues: IssueAnswers, text?: string) {
  const root = branch(CHANGED);
  if (text !== undefined) write(root, "body.md", text);
  const { PATH, FAKE_GH, FAKE_ISSUES } = ghEnv(issues);
  const args = [SCRIPT, "--base", "main", ...(text === undefined ? [] : ["--pr-body", "body.md"])];
  const run = spawnSync("node", args, { cwd: root, env: { ...env, PATH, FAKE_GH, FAKE_ISSUES }, encoding: "utf8" });
  return { status: run.status, stdout: run.stdout, calls: ghCalls() };
}

describe("pnpm frozen:check: an approval by delegation (#1010)", () => {
  const READ = ["api repos/caelum29/calibre-mcp-next/issues/983"];

  it("passes when gh says the issue the body closes is labelled, before a PR exists", () => {
    expect(cli({ 983: { labels: ["delegated"] } }, body(KIND_2))).toMatchObject({ status: 0, calls: READ });
  });

  it.each([
    ["has no label", { 983: { labels: [] } }, "#983 has no label `delegated`"],
    ["cannot be read", "fail", "cannot read #983: error connecting to api.github.com"],
  ] as const)("exits 1 when the issue %s", (_label, issues, reason) => {
    const result = cli(issues, body(KIND_2));
    expect(result).toMatchObject({ status: 1, stdout: expect.stringContaining(reason), calls: READ });
  });

  it.each([
    ["no body", undefined],
    ["Artem's approval", body(BY_ARTEM)],
    ["a delegated form only in a code span", body(`\`${KIND_2}\``)],
  ])("asks gh nothing with %s", (_label, text) => {
    expect(cli({ 983: { labels: ["delegated"] } }, text).calls).toEqual([]);
  });
});

/** checkPrBody of a body whose one exception item holds `approval`. */
const opens = (approval: string) =>
  checkPrBody(`## Summary\n\nRefs #983.\n\n## Frozen-test exception\n\n- a.test.ts: the count. ${approval}\n`);

describe("checkPrBody: an approval by delegation lets the PR open (#1010)", () => {
  it.each([1, 2, 3])("passes kind %i, whatever the label", (kind) => {
    expect(opens(byDelegation(`kind ${kind} the reason`))).toEqual({ ok: true });
  });

  it.each(["kind 4 the limit is now 2", "kind 2", "the reason"])("fails %j, naming Artem's form", (words) => {
    expect(opens(byDelegation(words))).toEqual({
      ok: false,
      problems: [expect.stringContaining("has no approval with a kind for a.test.ts: write `Approved by Artem")],
    });
  });
});

describe("frozenCheck: review findings (#1010 review)", () => {
  it.each(["kind 2; kind 4 too", "kind 2 and 4 both", "kind 2, 4 changed", "kind 1 or kind 4"])(
    "refuses %j, which takes kind 4 in beside another",
    (words) => {
      const { code, report } = check(byDelegation(words), LABELLED);
      expect([code, report]).toEqual([1, expect.stringContaining("only Artem approves kind 4")]);
    },
  );

  it("passes a kind 2 whose reason holds the number 4", () => {
    expect(check(byDelegation("kind 2 the RED expected 4 Books"), LABELLED).code).toBe(0);
  });

  it.each([
    ["a comment", "<!-- Closes #983 -->"],
    ["a code span", "Refs #983, the template's `Closes #983`"],
    ["a fenced block", "```\nCloses #983\n```"],
    ["a fenced block with CRLF ends", "```\r\nCloses #983\r\n```"],
  ])("refuses a body whose only closing line is in %s, which GitHub does not read", (_label, closes) => {
    const result = cli({ 983: { labels: ["delegated"] } }, body(KIND_2).replace("Closes #983.", closes));
    expect(result).toMatchObject({
      status: 1,
      stdout: expect.stringContaining("the body closes no issue of this repository"),
    });
  });

  it("reads the added lines when git has an external diff tool", () => {
    const root = branch(CHANGED.replace("it(", "it.skip("));
    git(root, "config", "diff.external", "true");
    expect(frozenCheck({ cwd: root, base: "main", body: body(KIND_2), closed: LABELLED }).code).toBe(1);
  });

  it("still counts Artem's kind 4 on the line of a delegated kind 1", () => {
    expect(check(`${byDelegation("kind 1 moved.")} ${BY_ARTEM}`, LABELLED).code).toBe(0);
  });

  it.each([
    ["labelled", LABELLED, 0],
    ["not labelled", closing(), 1],
  ])("needs an approval that counts in each item that names the file, with the issue %s", (_label, closed, code) => {
    const text = `${body(BY_ARTEM)}- test/a.test.ts: again. ${KIND_2}\n`;
    expect(frozenCheck({ cwd: branch(CHANGED), base: "main", body: text, closed }).code).toBe(code);
  });

  it("gives each refused file its own sentence", () => {
    const root = branch(CHANGED);
    write(root, "test/b.test.ts", "expect(b).toBe(1);\n");
    git(root, "add", "-A");
    git(root, "commit", "-q", "-m", "test(read): failing test for #983");
    write(root, "test/b.test.ts", "expect(b).toBe(2);\n");
    git(root, "commit", "-q", "-am", "feat(read): b");
    const text = `${body(KIND_2)}- test/b.test.ts: the count. ${KIND_2}\n`;
    const { report } = frozenCheck({ cwd: root, base: "main", body: text, closed: closing() });
    const why = "does not count: #983 has no label `delegated`.";
    expect(report).toContain(
      `The approval by delegation of test/a.test.ts ${why} The approval by delegation of test/b.test.ts ${why}`,
    );
  });

  it("needs the labels when one item of several is approved by delegation", () => {
    const items = `- b.test.ts: x. ${BY_ARTEM}\n- a.test.ts: y. ${KIND_2}\n`;
    expect(holdsDelegatedApproval(`## Frozen-test exception\n\n${items}`)).toBe(true);
    expect(holdsDelegatedApproval(`## Frozen-test exception\n\n- b.test.ts: x. ${BY_ARTEM}\n`)).toBe(false);
  });
});

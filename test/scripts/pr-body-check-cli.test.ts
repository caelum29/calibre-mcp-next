// Retro 15: #236 ran `node scripts/pr-body-check.mjs < pr-body.md` with no BODY and the script printed
// `ok`, so a body CI rejects passed both checks. The CLI checks BODY or one file, never nothing (#279).
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { ghCalls, ghEnv, type IssueAnswers } from "./issue-gh.js";

const CLI = join(import.meta.dirname, "../../scripts/pr-body-check.mjs");
const BAD_BODY = "## Summary\n\nCloses #5.\n\n## Deviations\n\nnone. The cap stays at 50.\n\n## Left undone\n\nnone\n";
const GOOD_BODY = "## Summary\n\nCloses #5.\n\n## Deviations\n\nnone\n\n## Left undone\n\nnone\n";
const PASS_ONE = "pass the body as BODY=… or as a file path";

interface Run {
  readonly body?: string;
  readonly input?: string | undefined;
  /** What the stand-in `gh` answers; #5 has no Old code unless a test says so. */
  readonly issues?: IssueAnswers;
  readonly ci?: boolean;
}

/** The CLI run with `args`, BODY set only when `body` is a string, and `input` on stdin. */
function cli(args: string[], { body, input, issues = { 5: "" }, ci = false }: Run = {}) {
  const env = ghEnv(issues);
  delete env.BODY;
  if (ci) env.GITHUB_ACTIONS = "true";
  if (body !== undefined) env.BODY = body;
  return spawnSync("node", [CLI, ...args], { env, input, encoding: "utf8" });
}

describe("scripts/pr-body-check.mjs: BODY or a file, never nothing (#279)", () => {
  const dir = mkdtempSync(join(tmpdir(), "pr-body-check-cli-"));
  const bad = join(dir, "bad.md");
  const good = join(dir, "good.md");
  writeFileSync(bad, BAD_BODY);
  writeFileSync(good, GOOD_BODY);
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("checks a body file given as its argument, as it checks BODY", () => {
    const fromFile = cli([bad]);
    expect([fromFile.status, fromFile.stderr]).toEqual([1, cli([], { body: BAD_BODY }).stderr]);
    expect(fromFile.stderr).toContain("PR body check failed:");
  });

  it("passes a valid body file", () => {
    const result = cli([good]);
    expect([result.status, result.stdout]).toEqual([0, expect.stringMatching(/^ok: /)]);
  });

  it.each([
    ["nothing", undefined],
    ["a body on stdin only", BAD_BODY],
  ])("exits 2 without printing ok when given %s", (_label, input) => {
    const result = cli([], { input });
    expect([result.status, result.stdout, result.stderr]).toEqual([2, "", expect.stringContaining(PASS_ONE)]);
  });

  it("checks an empty BODY and passes it, as CI needs for a PR with no body", () => {
    const result = cli([], { body: "" });
    expect([result.status, result.stdout]).toEqual([0, expect.stringMatching(/^ok: /)]);
  });

  it("exits 2 when given both BODY and a file", () => {
    const result = cli([good], { body: GOOD_BODY });
    expect([result.status, result.stdout, result.stderr]).toEqual([2, "", expect.stringContaining("not both")]);
  });

  it("exits 2 naming a body file it cannot read", () => {
    const result = cli([join(dir, "missing.md")]);
    expect([result.status, result.stdout, result.stderr]).toEqual([2, "", expect.stringContaining("missing.md")]);
  });

  it("exits 2 when given more than one file", () => {
    const result = cli([good, bad]);
    expect([result.status, result.stdout, result.stderr]).toEqual([2, "", expect.stringContaining(PASS_ONE)]);
  });
});

// #314: the CLI reads the closed issues and checks `## Old code` against their `### Old code`
describe("scripts/pr-body-check.mjs: the Old code verdicts (#314)", () => {
  const PORTING = { 5: "### Old code\n`src/a.ts`\n" };
  const WITH_VERDICT = `${GOOD_BODY}\n## Old code\n\n- \`src/a.ts\`: ported as is\n`;
  const NO_VERDICT = "`## Old code` is missing: this body closes #5";

  it.each([
    ["locally", false],
    ["in CI", true],
  ])("%s fails a body that closes a porting issue without its verdicts, and passes one with them", (_label, ci) => {
    const without = cli([], { body: GOOD_BODY, issues: PORTING, ci });
    expect([without.status, without.stderr]).toEqual([1, expect.stringContaining(NO_VERDICT)]);
    expect(cli([], { body: WITH_VERDICT, issues: PORTING, ci })).toMatchObject({ status: 0, stderr: "" });
  });

  it("reports the body's other problems and the missing verdicts together", () => {
    const { stderr } = cli([], { body: BAD_BODY, issues: PORTING });
    expect(stderr).toContain("`## Deviations` says `none` and then more text");
    expect(stderr).toContain(NO_VERDICT);
  });

  it("reads only the closed issues of this repository, each once", () => {
    ghCalls();
    const refs = "Refs #6. Closes other/repo#7. Closes caelum29/calibre-mcp-next#5.";
    const body = GOOD_BODY.replace("Closes #5.", `Closes #5. ${refs}`);
    expect(cli([], { body }).status).toBe(0);
    expect(ghCalls()).toEqual(["api repos/caelum29/calibre-mcp-next/issues/5"]);
  });

  it("reads an issue with no body as one without Old code", () => {
    expect(cli([], { body: GOOD_BODY, issues: { 5: null }, ci: true })).toMatchObject({ status: 0, stderr: "" });
  });

  it("passes locally when gh cannot read the issue, with one line that says why", () => {
    const result = cli([], { body: GOOD_BODY, issues: "fail" });
    expect([result.status, result.stdout]).toEqual([0, expect.stringMatching(/^ok: /)]);
    expect(result.stderr).toBe(
      "pr-body-check: the Old code check was skipped: cannot read #5: error connecting to api.github.com\n",
    );
  });

  it("still fails the body's other problems when gh cannot read the issue", () => {
    const result = cli([], { body: BAD_BODY, issues: "fail" });
    expect([result.status, result.stderr]).toEqual([1, expect.stringContaining("`## Deviations` says `none`")]);
  });

  it("fails in CI when gh cannot read the issue, with the reason", () => {
    const result = cli([], { body: GOOD_BODY, issues: "fail", ci: true });
    expect([result.status, result.stdout, result.stderr]).toEqual([
      1,
      "",
      "PR body check failed:\nthe Old code check cannot read #5: error connecting to api.github.com. Re-run the job if GitHub was unreachable.\n",
    ]);
  });
});

// Retro 15: #236 ran `node scripts/pr-body-check.mjs < pr-body.md` with no BODY and the script printed
// `ok`, so a body CI rejects passed both checks. The CLI checks BODY or one file, never nothing (#279).
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const CLI = join(import.meta.dirname, "../../scripts/pr-body-check.mjs");
const BAD_BODY = "## Summary\n\nCloses #5.\n\n## Deviations\n\nnone. The cap stays at 50.\n\n## Left undone\n\nnone\n";
const GOOD_BODY = "## Summary\n\nCloses #5.\n\n## Deviations\n\nnone\n\n## Left undone\n\nnone\n";
const PASS_ONE = "pass the body as BODY=… or as a file path";

/** The CLI run with `args`, BODY set only when `body` is a string, and `input` on stdin. */
function cli(args: string[], { body, input }: { body?: string; input?: string | undefined } = {}) {
  const env = { ...process.env };
  delete env.BODY;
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

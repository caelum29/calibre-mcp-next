// `pnpm metrics` (#541): escaped defects through SZZ. A fix's origin is the commit that last wrote the
// lines the fix deleted or changed; no git in here, only parsed commits, diffs and blame counts.
import { describe, expect, it } from "vitest";
import { analyze, changedRanges, classifySubject, deviationCount } from "../../scripts/lib/szz.mjs";

const commit = (sha: string, subject: string, date: string) => ({
  sha,
  subject,
  date,
  files,
});

const FEAT_X = commit("x", "feat(read): x", "2026-12-01T10:00:00Z");
const FEAT_Y = commit("y", "feat(write): y", "2026-12-02T10:00:00Z");

/** A diff of `file` whose one hunk has the header `@@ <hunk> @@`. */
const diffOf = (file: string, hunk: string) =>
  [`diff --git a/${file} b/${file}`, "index 1..2 100644", `--- a/${file}`, `+++ b/${file}`, `@@ ${hunk} @@`, ""].join(
    "\n",
  );

describe("analyze: SZZ links (#541)", () => {
  it("links a fix to the feature that wrote its lines, which counts as the origin of a later fix", () => {
    const fix = commit("f", "fix(read): f", "2026-12-01T12:30:00Z");
    const report = analyze({ commits: [fix, FEAT_X], blames: { f: { x: 3 } } });
    expect(report.fixes).toMatchObject([{ sha: "f", origin: { sha: "x" }, blamed: 3, total: 3, lagHours: 2.5 }]);
    expect(report.summary).toMatchObject({
      fixes: 1,
      withOrigin: 1,
      noOrigin: 0,
      featureCommits: 1,
      featureOrigins: 1,
    });
  });

  it("counts a fix that only adds lines under no origin, against no feature", () => {
    expect(changedRanges(diffOf("src/a.ts", "-4,0 +5,2"))).toEqual([]);
    const fix = commit("f", "fix: f", "2026-12-03T10:00:00Z");
    const report = analyze({ commits: [fix, FEAT_X], blames: { f: {} } });
    expect(report.fixes).toMatchObject([{ sha: "f", origin: null }]);
    expect(report.summary).toMatchObject({ fixes: 1, withOrigin: 0, noOrigin: 1, featureOrigins: 0 });
  });

  it("counts lines written by an earlier fix as a fix of a fix, not against a feature", () => {
    const first = commit("f", "fix: f", "2026-12-03T10:00:00Z");
    const second = commit("g", "fix: g", "2026-12-04T10:00:00Z");
    const report = analyze({ commits: [second, first, FEAT_X], blames: { f: { x: 1 }, g: { f: 2 } } });
    expect(report.summary).toMatchObject({ featureOrigins: 1, fixOfFix: [{ fix: "g", origin: "f" }] });
    expect(report.hotspots).toMatchObject([{ sha: "x", fixes: 1, fixesOfFix: 1 }]);
  });

  it("takes the commit with the most blamed lines as the origin and shows its share of the lines", () => {
    const fix = commit("f", "fix: f", "2026-12-03T10:00:00Z");
    const report = analyze({ commits: [fix, FEAT_Y, FEAT_X], blames: { f: { y: 2, x: 5 } } });
    expect(report.fixes).toMatchObject([{ origin: { sha: "x" }, blamed: 5, total: 7 }]);
    expect(report.summary.featureOrigins).toBe(1);
  });

  it("takes the newest of the commits that tie for the most lines", () => {
    const fix = commit("f", "fix: f", "2026-12-03T10:00:00Z");
    const report = analyze({ commits: [fix, FEAT_Y, FEAT_X], blames: { f: { x: 1, y: 1 } } });
    expect(report.fixes).toMatchObject([{ origin: { sha: "y" }, blamed: 1, total: 2 }]);
  });
});

describe("changedRanges (#541)", () => {
  it("gives the deleted and changed lines by their numbers before the commit", () => {
    expect(changedRanges(diffOf("src/a.ts", "-4,2 +4 ") + diffOf("src/b.ts", "-9 +9"))).toEqual([
      { file: "src/a.ts", start: 4, count: 2 },
      { file: "src/b.ts", start: 9, count: 1 },
    ]);
  });

  it("leaves out Markdown files and Nest module files", () => {
    expect(changedRanges(diffOf("src/AGENTS.md", "-1 +1") + diffOf("src/read.module.ts", "-2,3 +2"))).toEqual([]);
  });
});

describe("classifySubject (#541)", () => {
  it.each([
    ["feat(read)!: x", "feat", "read"],
    ["Merge pull request #59 from caelum29/fix/54-y", "fix", null],
    ["Add README", "other", null],
  ])("reads %s as %s with scope %s", (subject, type, scope) => {
    expect(classifySubject(subject)).toEqual({ type, scope });
  });
});

describe("deviationCount (#541)", () => {
  it("has no number for a body without a Deviations section", () => {
    expect(deviationCount("## Summary\n\n- x\n")).toBeNull();
  });

  it("counts 0 for none and one per bullet otherwise", () => {
    expect(deviationCount("## Deviations\n\nnone\n")).toBe(0);
    expect(
      deviationCount("## Deviations\n\n- a limit of 5\n  and why\n- a new error code\n\n## Decisions\n\n- z\n"),
    ).toBe(2);
  });
});

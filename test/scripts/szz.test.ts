// `pnpm metrics` (#541): escaped defects through SZZ. A fix's origin is the commit that last wrote the
// lines the fix deleted or changed; no git in here, only parsed commits, diffs and blame counts.
import { describe, expect, it } from "vitest";
import { analyze, changedRanges, classifySubject, deviationCount } from "../../scripts/lib/szz.mjs";
import { addBlame, deviationsByWeek, pullRequestNumber } from "../../scripts/lib/szz.mjs";
import { markdownReport } from "../../scripts/lib/szz-report.mjs";

const files = ["src/a.ts"];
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

describe("analyze: the report's numbers (#541)", () => {
  const since = new Date("2026-12-03T00:00:00Z");
  const old = commit("f", "fix: before", "2026-12-02T23:00:00Z");
  const fix = commit("g", "fix: after", "2026-12-07T00:00:00Z");

  it("reports the fixes and features from `since` on, with origins from any time", () => {
    const report = analyze({ commits: [fix, old, FEAT_X], blames: { f: { x: 1 }, g: { x: 2 } }, since });
    expect(report.fixes.map((row) => row.sha)).toEqual(["g"]);
    expect(report.fixes).toMatchObject([{ origin: { sha: "x" } }]);
    expect(report.summary).toMatchObject({ featureCommits: 0, featureOrigins: 0 });
    expect(report.hotspots).toEqual([]);
  });

  it("names the origins that are no feature or fix, and counts no feature that changes no src/ file", () => {
    const chore = commit("c", "chore: c", "2026-12-01T10:00:00Z");
    const docsOnly = { ...commit("d", "feat: d", "2026-12-01T11:00:00Z"), files: [] };
    const report = analyze({ commits: [fix, docsOnly, chore], blames: { g: { c: 1 } } });
    expect(report.summary).toMatchObject({
      originTypes: { chore: 1 },
      otherOrigins: [{ sha: "c", type: "chore" }],
      featureCommits: 0,
      featureOrigins: 0,
    });
  });

  it("measures hours from origin to fix", () => {
    const commits = [
      commit("c", "fix: y", "2026-12-06T10:00:00Z"),
      commit("b", "fix: y", "2026-12-01T13:00:00Z"),
      commit("a", "fix: y", "2026-12-01T11:00:00Z"),
    ];
    const blames = { a: { x: 1 }, b: { x: 1 }, c: { x: 1 } };
    const { summary } = analyze({ commits: [...commits, FEAT_X], blames });
    expect(summary.lag).toEqual({ medianHours: 3, withinHour: 1, afterFourDays: 1, maxDays: 5 });
  });

  it("has no lag without a linked fix", () => {
    const { summary } = analyze({ commits: [FEAT_X], blames: {} });
    expect(summary.lag).toEqual({ medianHours: null, withinHour: 0, afterFourDays: 0, maxDays: null });
  });

  it("counts fixes with an origin and features per ISO week, in UTC, the year of the week's Thursday", () => {
    const monday = commit("m", "feat: m", "2027-01-04T01:00:00+02:00");
    const newYear = commit("n", "feat: n", "2027-01-01T10:00:00Z");
    const linked = commit("g", "fix: g", "2027-01-05T10:00:00Z");
    const unlinked = commit("h", "fix: h", "2027-01-06T10:00:00Z");
    const report = analyze({ commits: [unlinked, linked, monday, newYear], blames: { g: { m: 1 } } });
    expect(report.weeks).toEqual([
      { week: "2026-W53", fixes: 0, features: 2 },
      { week: "2027-W01", fixes: 1, features: 0 },
    ]);
  });
});

describe("parsing git output (#541)", () => {
  it("takes no file from a removed line that reads like a header, or from a new file", () => {
    const removedDashes = `${diffOf("src/a.md", "-1 +0,0")}--- a/src/b.ts\n`;
    const added = "diff --git a/src/c.ts b/src/c.ts\n--- /dev/null\n+++ b/src/c.ts\n@@ -0,0 +1,3 @@\n";
    expect(changedRanges(removedDashes + added)).toEqual([]);
  });

  it("adds the lines of each commit in a porcelain blame", () => {
    const [x, y] = ["a".repeat(40), "b".repeat(40)];
    const porcelain = `${x} 1 1 2\n${x} 12 34\nauthor A\n\tfirst\n${x} 2 2\n\t${y} 9 9\n${y} 3 3 1\n\tthird\n`;
    expect(addBlame({ [y]: 1 }, porcelain)).toEqual({ [x]: 3, [y]: 2 });
  });

  it.each([
    ["feat(read): x (#19) (#87)", 87],
    ["Merge pull request #51", 51],
    ["docs: see (#5) for more", null],
    ["Add README", null],
  ])("reads the PR of %s as %s", (subject, number) => {
    expect(pullRequestNumber(subject)).toBe(number);
  });
});

describe("deviationsByWeek (#541)", () => {
  it("counts a body without the section apart, and the commits that name no merged PR", () => {
    const commits = [
      commit("d", "Add README", "2026-12-03T10:00:00Z"),
      commit("c", "fix: c (#3)", "2026-12-03T10:00:00Z"),
      commit("b", "feat: b (#2)", "2026-12-02T10:00:00Z"),
      commit("a", "feat: a (#1)", "2026-12-01T10:00:00Z"),
    ];
    const bodies = new Map([
      [1, "## Summary\n"],
      [2, "## Deviations\n\n- one\n- two\n"],
    ]);
    expect(deviationsByWeek({ commits, bodies })).toEqual({
      weeks: [{ week: "2026-W49", prs: 2, deviations: 2, noSection: 1 }],
      noPr: 2,
    });
  });

  it("reads `none` with a reason as 0 and a section with neither `none` nor a bullet as no section", () => {
    expect(deviationCount("## Deviations\n\nnone (Artem's decision)\n")).toBe(0);
    expect(deviationCount("## Deviations\n\n- none\n")).toBe(0);
    expect(deviationCount("## Deviations\n\nTo be written.\n")).toBeNull();
    expect(deviationCount(null)).toBeNull();
  });
});

describe("markdownReport (#541)", () => {
  const fix = commit("f".repeat(40), "fix: a | b", "2026-12-03T10:00:00Z");
  const second = commit("g".repeat(40), "fix: again", "2026-12-04T10:00:00Z");
  const feature = { ...FEAT_X, sha: "x".repeat(40) };
  const blames = { [fix.sha]: { [feature.sha]: 3 }, [second.sha]: { [fix.sha]: 1 } };
  const commits = [commit("h".repeat(40), "fix: adds", "2026-12-05T10:00:00Z"), second, fix, feature];
  // rendered inside each test: a mutation run does not see what a describe body calls
  const markdown = () =>
    markdownReport({
      range: "`main`",
      ...analyze({ commits, blames }),
      deviations: { weeks: [{ week: "2026-W49", prs: 4, deviations: 2, noSection: 1 }], noPr: 3 },
    });

  it("states the limits of SZZ, one line each", () => {
    expect(markdown()).toContain(
      "- Blame names the last commit that touched a line, so a refactor that moved code takes the blame for it.\n- A fix that only adds lines has no origin.\n",
    );
  });

  it("prints the summary rows", () => {
    expect(markdown()).toContain(
      [
        "| `fix:` commits | 3 |",
        "| no `src/` line deleted or changed, so no origin | 1 |",
        "| product fixes with an origin | 2 |",
        "| origin is not a `fix:` | 1 (1 feat) |",
        "| origin is another `fix:` (fix of a fix) | 1: `gggggggg` ← `ffffffff` |",
        "| `feat:`/`refactor:` commits changing `src/` | 1 |",
        "| of those, the origin of at least one later fix | 1 (100%) |",
        "| origins that are no `feat:`, `refactor:` or `fix:` | none |",
        "| hours from origin to fix | median 36; 0 within 1 h; 0 after 4 days or more; longest 2 days |",
      ].join("\n"),
    );
  });

  it("prints each fix with its origin, the lines blamed and the lag, a pipe escaped", () => {
    expect(markdown()).toContain("| `ffffffff` fix: a \\| b | `xxxxxxxx` feat(read): x | 3/3 | 48 |");
    expect(markdown()).toContain("| `hhhhhhhh` fix: adds | no origin | - | - |");
  });

  it("prints the weeks, the hotspots and the Deviations", () => {
    expect(markdown()).toContain("| 2026-W49 | 2 | 1 |");
    expect(markdown()).toContain("| `xxxxxxxx` feat(read): x | 1 | 1 |");
    expect(markdown()).toContain("| 2026-W49 | 4 | 2 | 1 |");
    expect(markdown()).toContain("left out of this table: 3.");
  });
});

const fixAt = (sha: string, date: string) => commit(sha, "fix: y", date);

describe("edges of the numbers (#541)", () => {
  it("orders the hotspots by their fixes, a fix of a fix included, and counts no fix among the origin types", () => {
    const commits = [
      fixAt("e", "2026-12-07T10:00:00Z"),
      fixAt("d", "2026-12-06T10:00:00Z"),
      fixAt("c", "2026-12-05T10:00:00Z"),
      fixAt("b", "2026-12-04T10:00:00Z"),
      fixAt("a", "2026-12-03T10:00:00Z"),
      FEAT_Y,
      { ...FEAT_X, subject: "refactor: x" },
    ];
    const blames = { a: { x: 1 }, b: { x: 1 }, c: { y: 1 }, d: { y: 1 }, e: { d: 1 } };
    const { hotspots, summary } = analyze({ commits, blames });
    expect(hotspots).toMatchObject([
      { sha: "y", fixes: 2, fixesOfFix: 1 },
      { sha: "x", fixes: 2, fixesOfFix: 0 },
    ]);
    expect(summary).toMatchObject({ originTypes: { feat: 2, refactor: 2 }, featureCommits: 2, otherOrigins: [] });
  });

  it("counts a fix of a fix that has no origin of its own as a fix of a fix in the hotspots too", () => {
    const commits = [
      fixAt("c", "2026-12-05T10:00:00Z"),
      fixAt("b", "2026-12-04T10:00:00Z"),
      fixAt("a", "2026-12-03T10:00:00Z"),
    ];
    const { hotspots } = analyze({ commits, blames: { b: { a: 1 }, c: { a: 1 } } });
    expect(hotspots).toMatchObject([{ sha: "a", fixes: 0, fixesOfFix: 2 }]);
  });

  it("counts a lag of exactly 1 h as within 1 h, and of exactly 96 h as after four days", () => {
    const commits = [fixAt("b", "2026-12-05T10:00:00Z"), fixAt("a", "2026-12-01T11:00:00Z"), FEAT_X];
    const { summary } = analyze({ commits, blames: { a: { x: 1 }, b: { x: 1 } } });
    expect(summary.lag).toMatchObject({ withinHour: 1, afterFourDays: 1 });
  });

  it("reads `since` as its own instant included, for fixes and for Deviations", () => {
    const since = new Date("2026-12-03T10:00:00Z");
    const commits = [
      commit("b", "fix: b (#2)", "2026-12-03T10:00:00Z"),
      commit("a", "feat: a (#1)", "2026-12-01T10:00:00Z"),
    ];
    const bodies = new Map([
      [1, "## Deviations\n\n- old\n"],
      [2, "## Deviations\n\n- one\n- two\n"],
    ]);
    expect(analyze({ commits, blames: {}, since }).summary.fixes).toBe(1);
    expect(deviationsByWeek({ commits, bodies, since })).toEqual({
      weeks: [{ week: "2026-W49", prs: 1, deviations: 2, noSection: 0 }],
      noPr: 0,
    });
  });

  it("splits a diff only at its own headers, not at a line that quotes one", () => {
    const quoting = `${diffOf("src/a.ts", "-1 +1")}-const x = "diff --git @@ ";\n@@ -9 +9 @@\n`;
    expect(changedRanges(quoting).map((range) => range.start)).toEqual([1, 9]);
  });

  it("reads an indented `none` as 0, and a `none` bullet with its reason below as the merge check does", () => {
    expect(deviationCount("## Deviations\n\n  none\n")).toBe(0);
    expect(deviationCount("## Deviations\n\n- none\n  and a reason\n")).toBe(1);
  });

  it("prints several origin types, the most frequent first, and dashes where there is nothing to measure", () => {
    const empty = { weeks: [], noPr: 0 };
    const nothing = markdownReport({ range: "r", ...analyze({ commits: [], blames: {} }), deviations: empty });
    expect(nothing).toContain("| origin is not a `fix:` | 0 |");
    expect(nothing).toContain("| origin is another `fix:` (fix of a fix) | 0 |");
    expect(nothing).toContain("| of those, the origin of at least one later fix | 0 |");
    expect(nothing).toContain("median -; 0 within 1 h; 0 after 4 days or more; longest - days");

    const commits = [
      fixAt("c", "2026-12-05T10:00:00Z"),
      fixAt("b", "2026-12-04T10:00:00Z"),
      fixAt("a", "2026-12-03T10:00:00Z"),
    ];
    const chore = commit("h", "chore: h", "2026-12-01T10:00:00Z");
    const blames = { a: { h: 1 }, b: { x: 1 }, c: { y: 1 } };
    const report = analyze({ commits: [...commits, chore, FEAT_Y, FEAT_X], blames });
    expect(markdownReport({ range: "r", ...report, deviations: empty })).toContain("| 3 (2 feat, 1 chore) |");
  });
});

describe("markdownReport: the whole document (#541)", () => {
  const feat = { sha: "a".repeat(40), subject: "feat: a" };
  const chore = { sha: "c".repeat(40), subject: "chore: c", type: "chore" };
  const docs = { sha: "d".repeat(40), subject: "docs: d", type: "docs" };
  const lone = { sha: "e".repeat(40), subject: "fix: e", date: "2026-12-03T10:00:00Z" };
  const linked = { ...lone, sha: "f".repeat(40), subject: "fix: f", origin: { ...feat, type: "feat" } };
  const report = {
    range: "`main` at `abc`, all commits",
    summary: {
      fixes: 9,
      noOrigin: 2,
      withOrigin: 7,
      originTypes: { chore: 1, feat: 4 },
      fixOfFix: [
        { fix: lone.sha, origin: linked.sha },
        { fix: feat.sha, origin: chore.sha },
      ],
      featureCommits: 4,
      featureOrigins: 2,
      otherOrigins: [chore, docs],
      lag: { medianHours: 2.4, withinHour: 1, afterFourDays: 3, maxDays: 7.6 },
    },
    weeks: [{ week: "2026-W49", fixes: 7, features: 4 }],
    fixes: [
      { ...linked, blamed: 2, total: 5, lagHours: 26.5 },
      { ...lone, origin: null, blamed: 0, total: 0, lagHours: null },
    ],
    hotspots: [{ ...feat, fixes: 4, fixesOfFix: 1 }],
    deviations: { weeks: [{ week: "2026-W49", prs: 6, deviations: 8, noSection: 1 }], noPr: 2 },
  };

  it("is the summary, the weeks, the fixes, the hotspots and the Deviations", () => {
    expect(markdownReport(report)).toBe(
      [
        "# Escaped defects (SZZ) and Deviations",
        "",
        "`main` at `abc`, all commits. ISO weeks are in UTC.",
        "",
        "- Blame names the last commit that touched a line, so a refactor that moved code takes the blame for it.",
        "- A fix that only adds lines has no origin.",
        "",
        "|  |  |",
        "|---|---|",
        "| `fix:` commits | 9 |",
        "| no `src/` line deleted or changed, so no origin | 2 |",
        "| product fixes with an origin | 7 |",
        "| origin is not a `fix:` | 5 (4 feat, 1 chore) |",
        "| origin is another `fix:` (fix of a fix) | 2: `eeeeeeee` ← `ffffffff`, `aaaaaaaa` ← `cccccccc` |",
        "| `feat:`/`refactor:` commits changing `src/` | 4 |",
        "| of those, the origin of at least one later fix | 2 (50%) |",
        "| origins that are no `feat:`, `refactor:` or `fix:` | `cccccccc` chore: c, `dddddddd` docs: d |",
        "| hours from origin to fix | median 2; 1 within 1 h; 3 after 4 days or more; longest 8 days |",
        "",
        "## Per ISO week",
        "",
        "| ISO week | fixes with an origin | `feat:`/`refactor:` commits changing `src/` |",
        "|---|---|---|",
        "| 2026-W49 | 7 | 4 |",
        "",
        "## Fixes",
        "",
        "| fix | origin | lines blamed | lag (h) |",
        "|---|---|---|---|",
        "| `ffffffff` fix: f | `aaaaaaaa` feat: a | 2/5 | 27 |",
        "| `eeeeeeee` fix: e | no origin | - | - |",
        "",
        "## Hotspots (origins with two or more fixes)",
        "",
        "| origin | fixes | fixes of a fix |",
        "|---|---|---|",
        "| `aaaaaaaa` feat: a | 4 | 1 |",
        "",
        "## Deviations per merged PR",
        "",
        "| ISO week | merged PRs | Deviations | PRs with no section |",
        "|---|---|---|---|",
        "| 2026-W49 | 6 | 8 | 1 |",
        "",
        "Commits that name no merged PR, left out of this table: 2.",
        "",
      ].join("\n"),
    );
  });
});

describe("edges the order of the input hides (#541)", () => {
  it("puts the origin with more fixes first, also when a smaller one is met first", () => {
    const commits = ["e", "d", "c", "b", "a"].map((sha) => fixAt(sha, "2026-12-03T10:00:00Z"));
    const blames = { e: { x: 1 }, d: { x: 1 }, c: { y: 1 }, b: { y: 1 }, a: { y: 1 } };
    const { hotspots } = analyze({ commits: [...commits, FEAT_Y, FEAT_X], blames });
    expect(hotspots.map((spot) => spot.sha)).toEqual(["y", "x"]);
  });

  it("reads a `none` bullet with trailing spaces as none", () => {
    expect(deviationCount("## Deviations\n\n- none  \n")).toBe(0);
  });
});

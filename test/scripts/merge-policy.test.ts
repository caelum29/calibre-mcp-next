// The merge policy (ADR-0048): which PRs may merge without Artem's word on each Deviation. The paths
// say how serious a change is, never the PR's own text, so a PR cannot talk its way into the soft zone.
import { describe, expect, it } from "vitest";
import { MAX_AUTO_DECIDED, mergePolicy } from "../../scripts/lib/merge-policy.mjs";
import { mergeRecord } from "../../scripts/lib/pr-merge-check.mjs";

const decided = (name: string) => `- ${name}\n  Decided by Artem 2026-12-09: (a) as built.`;
const open = (name: string) => `- ${name}`;
const body = (...bullets: string[]) =>
  `## Summary\n\nx\n\n## Deviations\n\n${bullets.join("\n\n")}\n\n## Test plan\n\n- ok\n`;
const NONE = body("none");

describe("mergePolicy: the soft zone", () => {
  it("lets a PR with no Deviations through when it touches only soft paths", () => {
    const verdict = mergePolicy({ files: ["src/domain/book/x.ts", "test/domain/book/x.test.ts"], body: NONE });
    expect(verdict).toEqual({ allowed: true, reasons: [], autoDecided: [] });
  });

  it("decides up to the limit of undecided Deviations itself and names them", () => {
    const names = ["a limit", "an outcome", "a value"];
    const verdict = mergePolicy({ files: ["src/app/x.ts"], body: body(...names.map(open)) });
    expect(MAX_AUTO_DECIDED).toBe(3);
    expect(verdict.allowed).toBe(true);
    expect(verdict.autoDecided).toEqual(names);
  });

  it("parks a PR with more undecided Deviations than the limit", () => {
    const verdict = mergePolicy({ files: ["src/app/x.ts"], body: body(...["a", "b", "c", "d"].map(open)) });
    expect(verdict).toEqual({
      allowed: false,
      reasons: ["4 Deviations are undecided, more than 3: Artem decides them"],
      autoDecided: [],
    });
  });

  it("does not count a Deviation Artem already decided", () => {
    const verdict = mergePolicy({
      files: ["src/app/x.ts"],
      body: body(decided("a"), decided("b"), decided("c"), open("d"), open("e")),
    });
    expect(verdict.allowed).toBe(true);
    expect(verdict.autoDecided).toEqual(["d", "e"]);
  });

  it("keeps Markdown outside the instruction files and the README soft", () => {
    expect(mergePolicy({ files: ["README.md", "docs/notes/x.md"], body: NONE }).allowed).toBe(true);
  });
});

describe("mergePolicy: the hard zone", () => {
  const hard: [string, string][] = [
    [".github/workflows/ci.yml", "CI and repo settings"],
    [".githooks/pre-commit", "git hooks"],
    [".claude/hooks/guard-git.mjs", "agent hooks, skills and settings"],
    [".claude/skills/pr/SKILL.md", "agent hooks, skills and settings"],
    ["scripts/lib/merge-readiness.mjs", "scripts, where the merge checkers live"],
    ["patches/@nestjs__mcp@0.0.5.patch", "dependency patches"],
    ["src/tools/add-books.tool.ts", "the tool catalog and its wire names"],
    ["src/tools/pipeline/registry-tool-schemas.ts", "the tool catalog and its wire names"],
    ["src/domain/kernel/error-codes.ts", "error codes"],
    ["eval/tool-selection/cases/find.json", "the tool-selection eval"],
    ["docs/adr/0047-x.md", "decisions and instructions"],
    ["docs/agents/environment.md", "decisions and instructions"],
    ["GLOSSARY.md", "decisions and instructions"],
    ["AGENTS.md", "decisions and instructions"],
    ["src/domain/write/AGENTS.md", "decisions and instructions"],
    [".out-of-scope/custom-column-schema-changes.md", "decisions and instructions"],
    ["package.json", "root files: dependencies, toolchain and settings"],
    ["pnpm-lock.yaml", "root files: dependencies, toolchain and settings"],
    [".env.example", "root files: dependencies, toolchain and settings"],
    ["vitest.config.ts", "root files: dependencies, toolchain and settings"],
  ];

  it.each(hard)("parks a PR that touches %s", (file, why) => {
    const verdict = mergePolicy({ files: ["src/app/x.ts", file], body: NONE });
    expect(verdict).toEqual({ allowed: false, reasons: [`${file} (${why})`], autoDecided: [] });
  });

  it("parks a PR with decided Deviations too: Artem merges a hard PR himself", () => {
    expect(mergePolicy({ files: [".github/workflows/ci.yml"], body: body(decided("a")) }).allowed).toBe(false);
  });

  it("names every hard file once, in the order the PR lists them", () => {
    const verdict = mergePolicy({ files: ["package.json", "src/app/x.ts", "AGENTS.md", "package.json"], body: NONE });
    expect(verdict.reasons).toEqual([
      "package.json (root files: dependencies, toolchain and settings)",
      "AGENTS.md (decisions and instructions)",
    ]);
  });

  it("gives both a hard-path reason and the Deviation reason", () => {
    const verdict = mergePolicy({ files: ["package.json"], body: body(...["a", "b", "c", "d"].map(open)) });
    expect(verdict.reasons).toHaveLength(2);
  });
});

describe("mergePolicy: fail closed", () => {
  it("parks a PR whose file list is empty, since nothing was checked", () => {
    expect(mergePolicy({ files: [], body: NONE })).toEqual({
      allowed: false,
      reasons: ["the PR lists no changed files, so nothing was checked"],
      autoDecided: [],
    });
  });

  it("parks a PR with a Frozen-test exception: it holds Artem's approval to re-read", () => {
    const withException = `${NONE}\n## Frozen-test exception\n\n- test/x.test.ts: Approved by Artem 2026-12-09: ok\n`;
    const verdict = mergePolicy({ files: ["test/x.test.ts"], body: withException });
    expect(verdict.reasons).toEqual(["`## Frozen-test exception` holds an approval that Artem re-reads at merge"]);
  });
});

describe("mergeRecord: the log line a passed check leaves", () => {
  const review = "## Deviations\n\n- a limit\n- a value\n\n## Test plan\n\n- Code review: abcdef1\n";

  it("says how many Deviations the merge policy decided", () => {
    expect(mergeRecord(review, ["src/app/x.ts"])).toBe(
      "review abcdef1, 2 Deviations decided (2 by the merge policy, ADR-0048)",
    );
  });

  it("says nothing of the policy without the PR's files", () => {
    expect(mergeRecord(review)).toBe("review abcdef1, 2 Deviations decided");
  });

  it("says nothing of the policy when it decided none", () => {
    expect(mergeRecord(review, ["package.json"])).toBe("review abcdef1, 2 Deviations decided");
  });
});

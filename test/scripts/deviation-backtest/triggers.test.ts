// The Deviation backtest's hard triggers (#587 decision 3): paths and a Frozen-test exception that
// send a PR to Artem whatever the classifier says.
import { describe, expect, it } from "vitest";
import { hardTriggers } from "../../../scripts/lib/deviation-backtest/triggers.mjs";

const NO_FROZEN = "## Summary\n\nCloses #1.\n\n## Deviations\n\nnone\n";

describe("hardTriggers (#587 decision 3)", () => {
  it("fires on a CI workflow and not on the source file next to it", () => {
    expect(hardTriggers([".github/workflows/ci.yml", "src/a.ts"], NO_FROZEN)).toEqual([".github"]);
  });

  it.each([
    [".githooks/pre-commit", ".githooks"],
    [".claude/hooks/guard-git.mjs", ".claude/hooks"],
    [".claude/settings.json", ".claude/settings"],
    [".claude/settings.local.json", ".claude/settings"],
    [".claude/agents/deviation-classifier.md", "deviation-classifier"],
    ["scripts/merge-ready.mjs", "merge-ready"],
    ["scripts/lib/merge-readiness.mjs", "merge-ready"],
    ["scripts/lib/pr-merge-check.mjs", "pr-merge-check"],
    ["scripts/lib/pr-body-check.d.mts", "pr-body-check"],
    ["scripts/pr-body-check.mjs", "pr-body-check"],
    ["scripts/frozen-check.mjs", "frozen-check"],
    ["scripts/lib/frozen-check.mjs", "frozen-check"],
  ])("fires on %s as %s", (file, trigger) => {
    expect(hardTriggers([file], NO_FROZEN)).toEqual([trigger]);
  });

  it.each([
    "AGENTS.md",
    "docs/adr/0014-test-first-at-seams-agreed-in-the-ticket.md",
    ".claude/skills/run-ticket/SKILL.md",
    ".claude/agents/other.md",
    "scripts/lib/old-code-check.mjs",
    "test/scripts/pr-body-check.test.ts",
  ])("leaves %s to the classifier", (file) => {
    expect(hardTriggers([file], NO_FROZEN)).toEqual([]);
  });

  it("names each trigger once, in a fixed order", () => {
    expect(hardTriggers(["scripts/frozen-check.mjs", ".github/a.yml", ".github/b.yml"], NO_FROZEN)).toEqual([
      ".github",
      "frozen-check",
    ]);
  });

  it("fires on a Frozen-test exception with an item, or with prose only", () => {
    const item = `${NO_FROZEN}\n## Frozen-test exception\n\n- \`test/a.test.ts\`: renamed fake.\n`;
    const prose = `${NO_FROZEN}\n## Frozen-test exception\n\nThe RED lines of \`test/a.test.ts\` moved.\n`;
    expect(hardTriggers([], item)).toEqual(["Frozen-test exception"]);
    expect(hardTriggers([], prose)).toEqual(["Frozen-test exception"]);
  });

  it("does not fire on a Frozen-test exception that says none", () => {
    expect(hardTriggers([], `${NO_FROZEN}\n## Frozen-test exception\n\nnone\n`)).toEqual([]);
  });
});

describe("hardTriggers: what counts as an empty Frozen-test exception (#587)", () => {
  it("does not fire on an indented none between blank lines", () => {
    expect(hardTriggers([], `${NO_FROZEN}\n## Frozen-test exception\n\n   \n  none  \n`)).toEqual([]);
  });

  it("fires on none followed by more text", () => {
    expect(hardTriggers([], `${NO_FROZEN}\n## Frozen-test exception\n\nnone\n\nThe RED line moved.\n`)).toEqual([
      "Frozen-test exception",
    ]);
  });
});

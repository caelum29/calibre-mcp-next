// What guard-git holds against a merge, from the PR body and the files the branch changed after its
// code review (#280). PR #277 merged a `src/` change made after its review, and PR #273 merged eight
// Deviations with no decision recorded.
import { describe, expect, it } from "vitest";
import { mergeProblems, reviewedCommit } from "../../scripts/lib/pr-merge-check.mjs";

const SHA = "917d650";
const DECIDED = "Decided by Artem 2026-12-02: (a)";
const NO_REVIEW = "no code review recorded: run the code-review skill and add `Code review: <sha>` to `## Test plan`";
const SRC_CHANGED = `src/ changed after the code review at ${SHA}: run the code-review skill on ${SHA}..HEAD and update the \`Code review:\` line`;
const ASK_ARTEM = "ask Artem for a word on each Deviation and write it into the body first";

function body({ deviations = "none", testPlan = `- Code review: ${SHA}` } = {}): string {
  return `## Summary\n\nRefs #5.\n\n## Deviations\n\n${deviations}\n\n## Test plan\n\n- \`pnpm check\`: pass\n${testPlan}\n\n## Left undone\n\nnone\n`;
}

describe("reviewedCommit (#280)", () => {
  it.each([
    ["a bullet", `- Code review: ${SHA}`],
    ["a plain line", `Code review: ${SHA}`],
    ["a sha in backticks", `- Code review: \`${SHA}\``],
    ["a bold label", `- **Code review:** ${SHA}`],
    ["text after the sha", `- Code review: ${SHA}, 2 findings fixed`],
  ])("reads the sha from %s", (_label, testPlan) => {
    expect(reviewedCommit(body({ testPlan }))).toBe(SHA);
  });

  it("reads a full sha from a body with CRLF line ends", () => {
    const full = "917d6506a1b2c3d4e5f60718293a4b5c6d7e8f90";
    expect(reviewedCommit(body({ testPlan: `- Code review: ${full}` }).replaceAll("\n", "\r\n"))).toBe(full);
  });

  it.each([
    ["no line", ""],
    ["the template's placeholder", "- Code review: <sha>"],
    ["a word instead of a sha", "- Code review: done"],
    ["a sha too short for git", "- Code review: 917d65"],
    ["a word that starts like a sha", "- Code review: 917d650x"],
    ["a comment", `<!-- Code review: ${SHA} -->`],
    ["a fenced block", `\`\`\`\nCode review: ${SHA}\n\`\`\``],
    ["a sentence that names it", `- I will add Code review: ${SHA} later`],
  ])("finds none in %s", (_label, testPlan) => {
    expect(reviewedCommit(body({ testPlan }))).toBeUndefined();
  });

  it("finds none outside ## Test plan", () => {
    expect(
      reviewedCommit(`## Summary\n\nCode review: ${SHA}\n\n## Test plan\n\n- \`pnpm check\`: pass\n`),
    ).toBeUndefined();
  });
});

describe("mergeProblems: the code review (#280)", () => {
  it("names a missing Code review line", () => {
    expect(mergeProblems(body({ testPlan: "" }), [])).toEqual([NO_REVIEW]);
  });

  it("names a missing Code review line for an empty body", () => {
    expect(mergeProblems("", [])).toEqual([NO_REVIEW]);
  });

  it("names a src/ change after the review", () => {
    expect(mergeProblems(body(), ["docs/x.md", "src/domain/write/tag-ops.ts"])).toEqual([SRC_CHANGED]);
  });

  it.each([
    ["nothing", []],
    ["only tests, docs, scripts and hooks", ["test/a.test.ts", "docs/a.md", "scripts/a.mjs", ".claude/hooks/a.mjs"]],
    ["a src folder that is not the root's", ["test/fixtures/src/a.ts", "src-notes.md"]],
  ])("holds nothing against a branch that changed %s after the review", (_label, files) => {
    expect(mergeProblems(body(), files)).toEqual([]);
  });
});

describe("mergeProblems: Deviations (#280)", () => {
  it.each([
    ["on the bullet's line", `- The cap is 50. ${DECIDED}`],
    ["on a nested line", `- The cap is 50.\n  - (a) now: 50\n  - ${DECIDED}`],
    ["in bold", `- The cap is 50.\n  **${DECIDED}**`],
    ["with a bold label", "- The cap is 50.\n  **Decided by Artem 2026-12-02:** (a)"],
    ["on every one of several", `- The cap is 50. ${DECIDED}\n- The limit is 9.\n  ${DECIDED}`],
    ["on a numbered item", `1. The cap is 50.\n   ${DECIDED}`],
  ])("passes a decision %s", (_label, deviations) => {
    expect(mergeProblems(body({ deviations }), [])).toEqual([]);
  });

  it.each([
    ["none", "none"],
    ["a none bullet", "- none"],
    ["only a comment", "<!-- one bullet per Deviation -->"],
  ])("passes %s", (_label, deviations) => {
    expect(mergeProblems(body({ deviations }), [])).toEqual([]);
  });

  it("passes a body with no ## Deviations section", () => {
    expect(mergeProblems(`## Test plan\n\n- Code review: ${SHA}\n\n- an item of the test plan\n`, [])).toEqual([]);
  });

  it.each([
    ["no decision", "- The cap is 50."],
    ["a decision without a date", "- The cap is 50. Decided by Artem: (a)"],
    ["a decision without a word", "- The cap is 50. Decided by Artem 2026-12-02:"],
    ["someone else's decision", "- The cap is 50. Decided by Claude 2026-12-02: (a)"],
    ["a decision only above the bullets", `${DECIDED} for all.\n\n- The cap is 50.`],
    ["a decision only in a comment", `- The cap is 50. <!-- ${DECIDED} -->`],
    ["a numbered item", "1. The cap is 50."],
  ])("names a Deviation with %s", (_label, deviations) => {
    const problems = mergeProblems(body({ deviations }), []);
    expect(problems).toEqual([expect.stringContaining(ASK_ARTEM)]);
    expect(problems[0]).toContain("The cap is 50.");
  });

  it("names only the undecided ones of several", () => {
    const [problem] = mergeProblems(body({ deviations: `- The cap is 50. ${DECIDED}\n- The limit is 9.` }), []);
    expect(problem).toContain('"The limit is 9."');
    expect(problem).not.toContain("The cap is 50.");
  });
});

it("lists every problem at once (#280)", () => {
  expect(mergeProblems(body({ deviations: "- The cap is 50.", testPlan: "" }), ["src/main.ts"])).toEqual([
    NO_REVIEW,
    expect.stringContaining(ASK_ARTEM),
  ]);
});

// mutants of #280: the separator of two names, and a `- none` with spaces after it
describe("mergeProblems: edges (#280)", () => {
  it("separates the names of two undecided Deviations", () => {
    const [problem] = mergeProblems(body({ deviations: "- The cap is 50.\n- The limit is 9." }), []);
    expect(problem).toContain('"The cap is 50.", "The limit is 9."');
  });

  it("passes a none bullet with spaces after it", () => {
    expect(mergeProblems(body({ deviations: "- none  " }), [])).toEqual([]);
  });
});

describe("reviewedCommit: review findings (#280 review)", () => {
  it.each([
    ["the end of a two-dot range", `- Code review: 0a1b2c3..${SHA}`],
    ["the end of a three-dot range", `- Code review: \`0a1b2c3...${SHA}\``],
    ["a ticked checkbox", `- [x] Code review: ${SHA}`],
    ["a line in backticks", `- \`Code review: ${SHA}\``],
  ])("reads the sha from %s", (_label, testPlan) => {
    expect(reviewedCommit(body({ testPlan }))).toBe(SHA);
  });

  it("finds none in an open checkbox", () => {
    expect(reviewedCommit(body({ testPlan: `- [ ] Code review: ${SHA}` }))).toBeUndefined();
  });
});

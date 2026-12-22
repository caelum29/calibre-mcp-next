// What guard-git holds against a merge, from the PR body and the files the branch changed after its
// code review (#280). PR #277 merged a `src/` change made after its review, and PR #273 merged eight
// Deviations with no decision recorded.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { mergeProblems, reviewedCommit } from "../../scripts/lib/pr-merge-check.mjs";

const SHA = "917d650";
const DECIDED = "Decided by Artem 2026-12-02: (a)";
const NO_REVIEW = "no code review recorded: run the code-review skill and add `Code review: <sha>` to `## Test plan`";
const SRC_CHANGED = `src/domain/write/tag-ops.ts changed after the code review at ${SHA}: run the code-review skill on ${SHA}..HEAD and update the \`Code review:\` line`;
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

  it("names the first file that is not Markdown changed after the review", () => {
    expect(mergeProblems(body(), ["docs/x.md", "src/domain/write/tag-ops.ts", "src/main.ts"])).toEqual([SRC_CHANGED]);
  });

  it.each([
    ["nothing", []],
    ["only Markdown", ["docs/a.md", "AGENTS.md", "eval/tool-selection/README.md"]],
  ])("holds nothing against a branch that changed %s after the review", (_label, files) => {
    expect(mergeProblems(body(), files)).toEqual([]);
  });
});

// retro 18: after their reviews PR #341 changed a scorer rule, PR #340 the guard-git hook and PR #336 CI's
// workflow, none of them under src/; the list is open so the next gate is not missed (#345)
describe("mergeProblems: what counts as changed after the review (#345)", () => {
  const PR_341 = readFileSync(join(import.meta.dirname, "..", "fixtures", "pr-bodies", "341.txt"), "utf8");
  const PR_341_FILES = [
    "eval/tool-selection/README.md",
    "scripts/lib/tool-eval/case.mts",
    "scripts/lib/tool-eval/score.mts",
    "test/scripts/tool-eval/score.test.ts",
  ];

  it("names PR #341's scorer change after addde96", () => {
    expect(mergeProblems(PR_341, PR_341_FILES)).toEqual([
      "scripts/lib/tool-eval/case.mts changed after the code review at addde96: run the code-review skill on addde96..HEAD and update the `Code review:` line",
    ]);
  });

  it.each([
    ".github/workflows/ci.yml",
    ".claude/hooks/guard-git.mjs",
    ".claude/settings.json",
    ".githooks/pre-commit",
    "test/a.test.ts",
    "package.json",
    "pnpm-lock.yaml",
    "patches/@nestjs__mcp.patch",
    "vitest.config.ts",
    "docs/notes.md.txt",
  ])("counts %s", (file) => {
    expect(mergeProblems(body(), [file])).toEqual([expect.stringMatching(/ changed after the code review at /)]);
  });

  it("holds nothing against PR #341's README change alone", () => {
    expect(mergeProblems(PR_341, ["eval/tool-selection/README.md"])).toEqual([]);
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

// an item that quoted the form counted as decided: the merge gate read inside code spans (#603)
describe("mergeProblems: a marker quoted in a code span (#603)", () => {
  const QUOTED = "Decided by Artem 2026-01-01: ok";

  it.each([
    ["in single backticks", `- The doc shows \`${QUOTED}\`.`],
    ["in double backticks", `- The doc shows \`\`${QUOTED}\`\`.`],
    ["after a shorter run inside a longer span", `- The doc shows \`\`a\`b ${QUOTED}\`\`.`],
    ["after a longer run inside a shorter span", `- The doc shows \`a\`\`b ${QUOTED}\`.`],
    ["in a span opened on the line above", `- The doc shows \`the line\n  ${QUOTED}\` here.`],
    ["below an unmatched backtick in another paragraph", `- A stray \` tick.\n\n  \`${QUOTED}\``],
  ])("names a Deviation that only quotes a decision %s", (_label, deviations) => {
    expect(mergeProblems(body({ deviations }), [])).toEqual([expect.stringContaining(ASK_ARTEM)]);
  });

  it.each([
    ["on a line with code spans", `- The \`limit\` is \`50\`. ${DECIDED}, not \`60\`.`],
    ["whose words are only a code span", "- The cap is 50.\n  Decided by Artem 2026-12-13: `a`"],
    ["after an unmatched backtick", `- A stray \` tick. ${DECIDED}`],
    ["after an unmatched run and before a span of another length", `- A stray \`\` tick. ${DECIDED} \`x\``],
    ["after an escaped backtick", `- A \\\` tick. ${DECIDED} \`x\``],
    ["a paragraph below an unmatched backtick", `- A stray \` tick.\n\n  ${DECIDED} \`x\``],
    ["in a nested bullet below an unmatched backtick", `- A stray \` tick.\n  - ${DECIDED} \`x\``],
  ])("passes a decision %s", (_label, deviations) => {
    expect(mergeProblems(body({ deviations }), [])).toEqual([]);
  });
});

// the Spec review's probes of the first fix: each hid a real decision (#603)
describe("mergeProblems: a code span stays inside its block (#603)", () => {
  it.each([
    ["between code spans that quote comments", `- \`<!-- a -->\` is kept. ${DECIDED}, keep \`<!-- b -->\` too.`],
    ["after a comment that holds a backtick", `- A <!-- \` --> tick. ${DECIDED} \`x\``],
    ["between two indented fences", `- A.\n  \`\`\`diff\n  - old\n  \`\`\`\n  ${DECIDED}\n  \`\`\`sh\n  ls\n  \`\`\``],
    ["after a fence, before a triple backtick span", `- A.\n  \`\`\`\n\n  \`\`\`\n  ${DECIDED} \`\`\`y\`\`\``],
    ["below a heading under an unmatched backtick", `- A stray \` tick.\n  ### Note\n  ${DECIDED} \`x\``],
    ["in a quote below an unmatched backtick", `- A stray \` tick.\n  > ${DECIDED} \`x\``],
    ["in a table below an unmatched backtick", `- A stray \` tick.\n  | ${DECIDED} \`x\` |`],
  ])("passes a decision %s", (_label, deviations) => {
    expect(mergeProblems(body({ deviations }), [])).toEqual([]);
  });
});

// the second review round: a comment over several blocks, and a wrapped span with a pipe (#603)
describe("mergeProblems: comments and code spans are read in one pass (#603)", () => {
  it.each([
    ["only in a comment with a backtick", "- A.\n  <!--\n  - Decided by Artem 2026-01-01: ok, a ` tick --> and `x`"],
    [
      "only in a span wrapped before a pipe",
      '- The doc shows `gh pr view\n  | grep "Decided by Artem 2026-01-01: ok"` here.',
    ],
  ])("names a Deviation with a marker %s", (_label, deviations) => {
    expect(mergeProblems(body({ deviations }), [])).toEqual([expect.stringContaining(ASK_ARTEM)]);
  });

  it("passes a decision after a comment over a list line that holds a backtick", () => {
    const deviations = `- A.\n  <!--\n  - drop the \` tick --> ${DECIDED}, keep \`x\``;
    expect(mergeProblems(body({ deviations }), [])).toEqual([]);
  });
});

// an HTML comment that opens a line ends the paragraph above it (#603 review)
describe("mergeProblems: a comment on the line below a backtick (#603)", () => {
  it("names a Deviation with a marker only in that comment", () => {
    const deviations = "- A stray ` tick.\n  <!-- ` Decided by Artem 2026-01-01: ok -->";
    expect(mergeProblems(body({ deviations }), [])).toEqual([expect.stringContaining(ASK_ARTEM)]);
  });
});

// a fenced block indented inside a list item counted as Artem's decision: only column-0 fences were cut (#604)
describe("mergeProblems: a marker quoted in a fenced block (#604)", () => {
  const Q = "Decided by Artem 2026-01-01: ok";

  it.each([
    ["indented inside the item", ["- A.", "", "  ```md", `  ${Q}`, "  ```"]],
    ["of tildes", ["- A.", "  ~~~", `  ${Q}`, "  ~~~"]],
    ["of tildes with a backtick after them", ["- A.", "  ~~~ `x`", `  ${Q}`, "  ~~~"]],
    ["in a nested item", ["- A.", "  - B:", "", "    ```", `    ${Q}`, "    ```"]],
    ["opened on the item's own line", ["- ```", `  ${Q}`, "  ```"]],
    ["that is never closed", ["- A.", "  ```", `  ${Q}`]],
    ["of four backticks that holds three", ["- A.", "  ````", "  ```", `  ${Q}`, "  ```", "  ````"]],
    ["at column 0, closed by a longer line", ["- A.", "", "```", Q, "````"]],
    ["below a fence closed by a longer line", ["- A.", "", "```", "a", "````", "", "```", Q, "```"]],
  ])("names a Deviation that only quotes a decision in a fence %s", (_label, lines) => {
    expect(mergeProblems(body({ deviations: lines.join("\n") }), [])).toEqual([expect.stringContaining(ASK_ARTEM)]);
  });

  it.each([
    ["closed by a longer line", ["- A.", "  ```", "  x", "  ````", `  ${DECIDED}`]],
    ["of tildes that holds a backtick fence line", ["- A.", "  ~~~", "  ```", "  ~~~", `  ${DECIDED}`]],
    ["that holds an odd backtick", ["- A.", "  ```", "  a ` tick", "  ```", `  ${DECIDED} \`x\``]],
    ["that holds a comment opener", ["- A.", "  ```html", "  <!--", "  ```", `  ${DECIDED} <!-- note -->`]],
    ["that is only a triple backtick span", ["- A.", "  ```y``` is the form.", `  ${DECIDED}`]],
  ])("passes a decision after a fence %s", (_label, lines) => {
    expect(mergeProblems(body({ deviations: lines.join("\n") }), [])).toEqual([]);
  });

  it("names every item below a fence that is never closed, a decided one too", () => {
    const deviations = `- A.\n  \`\`\`\n  x\n- B. ${DECIDED}`;
    expect(mergeProblems(body({ deviations }), [])).toEqual([expect.stringContaining(`for "A.", "B. ${DECIDED}":`)]);
  });

  it("names the item below a fence that is never closed when its own fence quotes a decision", () => {
    const deviations = `- A.\n  \`\`\`\n  x\n- B.\n  \`\`\`\n  ${Q}\n  \`\`\``;
    expect(mergeProblems(body({ deviations }), [])).toEqual([expect.stringContaining('for "A.", "B.":')]);
  });

  it("keeps the sections between a triple backtick span that opens a line and an indented fence", () => {
    const text = `\`\`\`ts\`\`\` blocks.\n\n## Deviations\n\n- A.\n  \`\`\`\n  x\n  \`\`\`\n\n## Test plan\n\n- Code review: ${SHA}\n`;
    expect(mergeProblems(text, [])).toEqual([expect.stringContaining('for "A.":')]);
  });

  it("reads no commented-out review line under a fence that is never closed", () => {
    const testPlan = `\`\`\`\n<!--\n- Code review: ${SHA}\n-->`;
    expect(mergeProblems(body({ testPlan }), [])).toEqual([NO_REVIEW]);
  });

  it("reads no commented-out review line under a fence that the next item cuts off", () => {
    const testPlan = `  \`\`\`\n- x\n<!--\n- Code review: ${SHA}\n-->`;
    expect(mergeProblems(body({ testPlan }), [])).toEqual([NO_REVIEW]);
  });

  it("keeps the items between a quoted comment opener and an arrow under a cut-off fence", () => {
    const deviations = `- A. ${DECIDED}\n  \`\`\`\n  grep \`<!--\`\n- B.\n- C maps a --> b.`;
    expect(mergeProblems(body({ deviations }), [])).toEqual([expect.stringContaining('for "B.", "C maps a --> b.":')]);
  });

  it("keeps the sections between a triple backtick span that opens a line and a longer fence", () => {
    const notes = "## Notes\n\n````\nx\n````";
    const text = `\`\`\`ts\`\`\` blocks.\n\n## Deviations\n\n- A.\n\n${notes}\n\n## Test plan\n\n- Code review: ${SHA}\n`;
    expect(mergeProblems(text, [])).toEqual([expect.stringContaining('for "A.":')]);
  });

  // backtracking over the fence's length took 41 s on this body, the longest GitHub takes
  it("reads a fence line of tens of thousands of characters", () => {
    const deviations = `- A.\n  ${"~".repeat(32_000)}\n${"  x\n".repeat(8000)}`;
    expect(mergeProblems(body({ deviations }), [])).toEqual([expect.stringContaining('for "A.":')]);
  });

  it("still names an item below a fence that is never closed above the first item", () => {
    expect(mergeProblems(body({ deviations: "```\n\n- A." }), [])).toEqual([expect.stringContaining('for "A.":')]);
  });
});

const withException = (items: string) => `${body()}\n## Frozen-test exception\n\n${items}\n`;
// a pending Frozen-test item opens the PR, and holds its merge until Artem approves it (#724)
describe("mergeProblems: a pending Frozen-test exception (#724)", () => {
  const PENDING = "Pending Artem: a helper number outside every expect call";
  const APPROVED = "Approved by Artem 2026-12-22: kind 2";

  it("refuses a pending item, naming its file", () => {
    const items = `- test/a.test.ts: the filler. ${PENDING}`;
    expect(mergeProblems(withException(items), [])).toEqual([
      expect.stringContaining("still pending Artem's approval for test/a.test.ts:"),
    ]);
  });

  it("names the files of every pending item, not of the approved ones", () => {
    const items = `- a.test.ts: x. ${PENDING}\n- b.test.ts: y. ${APPROVED}\n- c.test.ts: z.\n  ${PENDING}`;
    expect(mergeProblems(withException(items), [])).toEqual([
      expect.stringContaining("still pending Artem's approval for a.test.ts, c.test.ts:"),
    ]);
  });

  it("refuses an item that holds a pending line beside an approval, as a later change to the same file", () => {
    const items = `- a.test.ts: x. ${APPROVED}\n  Also the helper. ${PENDING}`;
    expect(mergeProblems(withException(items), [])).toEqual([
      expect.stringContaining("still pending Artem's approval for a.test.ts:"),
    ]);
  });

  it.each([
    ["a bold label closed before the colon", `- a.test.ts: x. ${APPROVED}\n  **Pending Artem**: the helper`],
    ["a lower-case form", `- a.test.ts: x. ${APPROVED}\n  pending Artem: the helper`],
    ["a paragraph above the first item", `a.test.ts: ${PENDING}\n\n- a.test.ts: x. ${APPROVED}`],
    ["a thematic break", `- a.test.ts: x. ${APPROVED}\n\n---\n\n- a.test.ts: the helper. ${PENDING}`],
    ["a second section", `- a.test.ts: x. ${APPROVED}\n\n## Frozen-test exception\n\n- a.test.ts: y. ${PENDING}`],
  ])("refuses a pending line behind %s", (_label, items) => {
    expect(mergeProblems(withException(items), [])).toEqual([
      expect.stringContaining("still pending Artem's approval for a.test.ts:"),
    ]);
  });

  it.each([
    [
      "an unclosed fence in an earlier item",
      `- a.test.ts: x. ${APPROVED}\n\n  \`\`\`\n  cut\n- a.test.ts: y. ${PENDING}`,
    ],
    ["an unclosed fence above the section", `\`\`\`\ncut\n\n## Frozen-test exception\n\n- a.test.ts: y. ${PENDING}`],
  ])("refuses a pending line below %s", (_label, items) => {
    expect(mergeProblems(withException(items), [])).toEqual([
      expect.stringContaining("still pending Artem's approval for a.test.ts:"),
    ]);
  });

  it.each([
    ["the file its item names on a later line", `- The helper. ${PENDING}\n  In a.test.ts.`, "a.test.ts"],
    ["the line itself when its item names no file", `- The helper. ${PENDING}`, `"- The helper. ${PENDING}"`],
    ["a nested line without its indent", `- The helper.\n  ${PENDING}`, `"${PENDING}"`],
  ])("names %s", (_label, items, name) => {
    expect(mergeProblems(withException(items), [])).toEqual([
      expect.stringContaining(`still pending Artem's approval for ${name}:`),
    ]);
  });

  it("does not read the words of a section above the exception as a pending line", () => {
    const deviations = "- This was pending Artem: now done. Decided by Artem 2026-12-22: (a)";
    const text = `${body({ deviations })}\n## Frozen-test exception\n\n- a.test.ts: x. ${APPROVED}\n`;
    expect(mergeProblems(text, [])).toEqual([]);
  });

  it.each([
    ["an approved item", `- a.test.ts: x. ${APPROVED}`],
    ["a pending form quoted in a code span", `- a.test.ts: x, was \`${PENDING}\`. ${APPROVED}`],
  ])("passes %s", (_label, items) => {
    expect(mergeProblems(withException(items), [])).toEqual([]);
  });
});

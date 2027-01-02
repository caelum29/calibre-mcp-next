// In a ticket labelled `delegated`, a session and a reviewer that agree may decide a Deviation for Artem
// (ADR-0068, #1010): the merge check counts their line only when every issue the PR closes has the label.
import { describe, expect, it } from "vitest";
import type { ClosedIssues } from "../../scripts/lib/delegation.mjs";
import { mergeProblems } from "../../scripts/lib/pr-merge-check.mjs";

const DECIDED = "Decided by delegation 2027-01-10: (a) keep 50; reviewer: the ticket names no other limit";
const ASK_ARTEM = "ask Artem for a word on each Deviation and write it into the body first";

const body = (deviations: string) =>
  `Closes #983.\n\n## Deviations\n\n${deviations}\n\n## Test plan\n\n- Code review: 917d650\n`;

/** The closed issues as `gh` gives them, each with its labels. */
const closing = (labels: Readonly<Record<number, readonly string[]>>, failed?: string): ClosedIssues => ({
  issues: Object.entries(labels).map(([number, names]) => ({
    number: Number(number),
    labels: names.map((name) => ({ name })),
  })),
  failed,
});

const LABELLED = closing({ 983: ["enhancement", "delegated"], 984: ["delegated"] });

describe("mergeProblems: a decision by delegation (#1010)", () => {
  it.each([
    ["on the bullet's line", `- The cap is 50. ${DECIDED}`],
    ["on a nested line", `- The cap is 50.\n  ${DECIDED}`],
    ["in a nested bullet, in bold", `- The cap is 50.\n  - **${DECIDED}**`],
    [
      "with a bold label",
      "- The cap is 50.\n  **Decided by delegation 2027-01-10:** (b) 60; reviewer: as the ADR says",
    ],
    [
      "wrapped over two lines",
      "- The cap is 50.\n  Decided by delegation 2027-01-10: (a) keep 50;\n  reviewer: the ADR says so",
    ],
    ["whose choice holds a semicolon", `- The cap is 50. ${DECIDED.replace("keep 50", "keep 50; not 60")}`],
    ["whose choice and reason are code spans", "- A. Decided by delegation 2027-01-10: (a) `50`; reviewer: `limit`"],
  ])("passes one %s when every closed issue is labelled", (_label, deviations) => {
    expect(mergeProblems(body(deviations), [], LABELLED)).toEqual([]);
  });

  it.each([
    ["one closed issue has no label", closing({ 983: ["delegated"], 31: ["hitl"] }), "#31 has no label `delegated`"],
    ["two have none", closing({ 30: [], 983: ["delegated"], 31: [] }), "#30, #31 have no label `delegated`"],
    ["the body closes no issue", closing({}), "the body closes no issue of this repository"],
    [
      "a closed issue could not be read",
      closing({ 983: ["delegated"] }, "cannot read #984: gh did not answer in 5 s"),
      "cannot read #984: gh did not answer in 5 s",
    ],
  ])("names the Deviation as undecided when %s, and says why", (_label, closed, reason) => {
    expect(mergeProblems(body(`- The cap is 50. ${DECIDED}`), [], closed)).toEqual([
      `\`Decided by delegation\` does not count for "The cap is 50. ${DECIDED}", because ${reason}: ${ASK_ARTEM}`,
    ]);
  });

  it("is undecided without the closed issues, as before", () => {
    expect(mergeProblems(body(`- The cap is 50. ${DECIDED}`), [])).toEqual([
      expect.stringMatching(/has no `Decided by Artem <YYYY-MM-DD>: …` line for "The cap is 50\./),
    ]);
  });
});

describe("mergeProblems: the form of a decision by delegation (#1010)", () => {
  const FORM = "`Decided by delegation <YYYY-MM-DD>: (<letter>) <choice>; reviewer: <why>`";

  it.each([
    ["no reviewer part", "Decided by delegation 2027-01-10: (a) keep 50"],
    ["an empty reason", "Decided by delegation 2027-01-10: (a) keep 50; reviewer: "],
    ["an empty choice", "Decided by delegation 2027-01-10: (a); reviewer: the ADR says so"],
    ["a choice of spaces", "Decided by delegation 2027-01-10: (a)  ; reviewer: the ADR says so"],
    ["no letter", "Decided by delegation 2027-01-10: keep 50; reviewer: the ADR says so"],
    ["the reviewer part in another bullet", "Decided by delegation 2027-01-10: (a) keep 50\n  - x; reviewer: yes"],
  ])("refuses a line with %s, and shows the form", (_label, line) => {
    expect(mergeProblems(body(`- The cap is 50.\n  ${line}`), [], LABELLED)).toEqual([
      `the delegation line for "The cap is 50." is not in the form ${FORM}: complete it, or ${ASK_ARTEM}`,
    ]);
  });

  it.each([
    ["no date", "Decided by delegation: (a) keep 50; reviewer: the ADR says so"],
    ["the form only in a code span", `The doc shows \`${DECIDED}\`.`],
    ["the form only in a fenced block", `\n  \`\`\`\n  ${DECIDED}\n  \`\`\``],
    ["the form only in a comment", `<!-- ${DECIDED} -->`],
  ])("reads no delegation line in an item with %s", (_label, text) => {
    expect(mergeProblems(body(`- The cap is 50. ${text}`), [], LABELLED)).toEqual([
      expect.stringContaining("has no `Decided by Artem <YYYY-MM-DD>: …` line for"),
    ]);
  });
});

describe("mergeProblems: Artem's decision in a delegated PR (#1010)", () => {
  const BY_ARTEM = "Decided by Artem 2027-01-10: (b)";

  it.each([
    ["every closed issue is labelled", LABELLED],
    ["one is not", closing({ 983: [] })],
  ])("still counts when %s, beside a delegation line too", (_label, closed) => {
    const deviations = `- The cap is 50. ${BY_ARTEM}\n- The limit is 9. ${DECIDED}\n  ${BY_ARTEM}`;
    expect(mergeProblems(body(deviations), [], closed)).toEqual([]);
  });

  it("names each undecided Deviation under its own reason", () => {
    const deviations = `- One.\n- Two.\n  ${DECIDED}\n- Three. ${BY_ARTEM}`;
    expect(mergeProblems(body(deviations), [], closing({ 983: [] }))).toEqual([
      expect.stringMatching(/line for "One\.": ask Artem/),
      expect.stringMatching(/^`Decided by delegation` does not count for "Two\.", because #983 has no label/),
    ]);
  });
});

/** A body with a Frozen-test approval by delegation beside `deviations`. */
const withApproval = (deviations: string) =>
  `${body(deviations)}\n## Frozen-test exception\n\n- a.test.ts: x. Approved by delegation 2027-01-10: kind 2 a typo\n`;

describe("mergeProblems: a delegation line beside an issue that was not read (#1010)", () => {
  const FAILED = "cannot read #984: gh did not answer in 5 s";
  const UNREAD = closing({ 983: ["delegated"] }, FAILED);

  it("says that an approval cannot be checked", () => {
    expect(mergeProblems(withApproval("none"), [], UNREAD)).toEqual([
      `the delegation line cannot be checked: ${FAILED}`,
    ]);
  });

  it("leaves it to the Deviation's own problem, among others", () => {
    const problems = mergeProblems(withApproval(`- One.\n- Two. ${DECIDED}`), [], UNREAD);
    expect(problems.filter((problem) => problem.includes(FAILED))).toEqual([
      expect.stringContaining('does not count for "Two.'),
    ]);
  });

  it("holds nothing against a body without a delegation line, or when every issue was read", () => {
    expect(mergeProblems(body("none"), [], UNREAD)).toEqual([]);
    expect(mergeProblems(withApproval("none"), [], LABELLED)).toEqual([]);
  });
});

it("quotes two undecided Deviations of one state apart (#1010)", () => {
  expect(mergeProblems(body(`- One. ${DECIDED}\n- Two. ${DECIDED}`), [], closing({}))).toEqual([
    expect.stringContaining(`"One. ${DECIDED}", "Two. ${DECIDED}", because the body closes no issue`),
  ]);
});

/** Delegated issues, each with whether the body names it only in code or in a comment. */
const named = (quoted: readonly boolean[]): ClosedIssues => ({
  issues: quoted.map((only, at) => ({ number: 983 + at, labels: [{ name: "delegated" }], quoted: only })),
});

// GitHub closes nothing on a keyword in code or in a comment (#1010 review)
describe("mergeProblems: an issue the body names only in code or in a comment (#1010)", () => {
  const deviations = `- The cap is 50. ${DECIDED}`;

  it("does not count as a closed issue", () => {
    expect(mergeProblems(body(deviations), [], named([true]))).toEqual([
      expect.stringContaining("because the body closes no issue of this repository"),
    ]);
  });

  it("does no harm beside one the body closes", () => {
    expect(mergeProblems(body(deviations), [], named([true, false]))).toEqual([]);
  });
});

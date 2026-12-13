// The Deviation backtest's body reader (#587): the items of a PR body's `## Deviations` and
// `## Frozen-test exception` sections, Artem's decision on each, and whether that decision accepted
// what the PR did (decision 5 of #587: anything else is an override, and an unreadable one counts as one).
import { describe, expect, it } from "vitest";
import { classifyDecision, extractItems, parseDecisions } from "../../../scripts/lib/deviation-backtest/body.mjs";

const DEVIATIONS = [
  "## Deviations",
  "",
  "- **`folder_unreadable` keeps three reasons.** The ticket named one.",
  "  - Раджу: (a), бо the reasons tell the agent what to fix.",
  "  - Decided by Artem 2026-12-10: (a) keep folder_unreadable with its three reasons.",
  "- **The cap is 65,000.**",
  "Decided by Artem 2026-12-10: (b), raise the cap to 70,000.",
].join("\n");

const FROZEN = [
  "## Frozen-test exception",
  "",
  '- `test/app/a.test.ts`: the RED fixture guessed the tag. Approved by Artem 2026-12-05: "2 a".',
  "- `test/app/b.test.ts`: Approved by Artem 2026-12-09: the flags now come from `WRITE_SERVER_FLAGS`.",
  "  Approved by Artem 2026-12-09: frozen ok",
].join("\n");

const body = (...sections: string[]): string => ["## Summary", "", "Closes #1.", "", ...sections].join("\n\n");

describe("parseDecisions (#587)", () => {
  it("reads each Deviation with its decision, and leaves the decision line out of the item's text", () => {
    expect(parseDecisions(body(DEVIATIONS, "## Test plan\n\n- `pnpm check`: pass"))).toEqual([
      {
        id: "D1",
        section: "deviation",
        text: "- **`folder_unreadable` keeps three reasons.** The ticket named one.\n  - Раджу: (a), бо the reasons tell the agent what to fix.",
        decision: "(a) keep folder_unreadable with its three reasons.",
      },
      {
        id: "D2",
        section: "deviation",
        text: "- **The cap is 65,000.**",
        decision: "(b), raise the cap to 70,000.",
      },
    ]);
  });

  it("reads Frozen-test items, removing an approval at the end of a line with its quoted words, and keeps the reason after one", () => {
    expect(parseDecisions(body(FROZEN))).toEqual([
      {
        id: "F1",
        section: "frozen",
        text: "- `test/app/a.test.ts`: the RED fixture guessed the tag.",
        decision: '"2 a".',
      },
      {
        id: "F2",
        section: "frozen",
        text: "- `test/app/b.test.ts`: the flags now come from `WRITE_SERVER_FLAGS`.",
        decision: "frozen ok",
      },
    ]);
  });

  it("reads no item from sections that say none, and none from a decision outside the two sections", () => {
    const decidedElsewhere = "## Decisions\n\n- **One file.** Decided by Artem 2026-12-03.";
    expect(parseDecisions(body(decidedElsewhere, "## Deviations\n\nnone", "## Frozen-test exception\n\nnone"))).toEqual(
      [],
    );
  });

  it("reads a Deviation without a decision line as undecided", () => {
    expect(parseDecisions(body("## Deviations\n\n- **A limit of 50.**"))).toEqual([
      { id: "D1", section: "deviation", text: "- **A limit of 50.**" },
    ]);
  });

  it("reads a decision line without a colon as its remaining words", () => {
    expect(parseDecisions(body("## Deviations\n\n- **A limit of 50.**\n  - Decided by Artem 2026-12-03."))).toEqual([
      { id: "D1", section: "deviation", text: "- **A limit of 50.**", decision: "." },
    ]);
  });

  it("reads a body with CRLF line ends", () => {
    expect(parseDecisions(body(DEVIATIONS).replaceAll("\n", "\r\n")).map(({ decision }) => decision)).toEqual([
      "(a) keep folder_unreadable with its three reasons.",
      "(b), raise the cap to 70,000.",
    ]);
  });
});

describe("classifyDecision (#587 decision 5)", () => {
  it.each([
    "(a) keep folder_unreadable with its three reasons.",
    "(a).",
    "(a)",
    "a, as the PR does.",
    "a",
    "yes (a).",
    "1a (stderr for both).",
    "3a, offer one name",
    "ok",
    "accepted, the case lint checks the model-visible list.",
    "row 10 of #443",
    "R2-Q4 of #452",
    "send an ISBN in `within` in both forms (option a).",
    "a failed count search leaves the empty result without the line (option a).",
  ])("reads %j as accepting what the PR does", (text) => {
    expect(classifyDecision(text)).toBe("accept");
  });

  it.each([
    "(b), raise the cap to 70,000.",
    "(b)",
    "b, remove both phrases.",
    "(c).",
    "2b (exits 1 with the server)",
    "1b, put the hints in structuredContent too",
    "file an issue (#444).",
    "combine the two; a full run on the final code follows.",
    "(a), and file an issue for the rest.",
  ])("reads %j as an override", (text) => {
    expect(classifyDecision(text)).toBe("override");
  });

  it.each(["???", ".", "", "a different limit would do"])("reads %j as unreadable", (text) => {
    expect(classifyDecision(text)).toBe("unreadable");
  });
});

describe("extractItems (#587: the body before Artem's first decision)", () => {
  const before = body("## Deviations\n\n- **The cap is 65,000.** Bumped from 60,000.");
  const decided = body(
    "## Deviations\n\n- **The cap is 70,000.**\n  Decided by Artem 2026-12-09: (b), raise the cap to 70,000.",
  );

  it("takes each Deviation's text from the last version with no decision, and its decision from the final body", () => {
    expect(extractItems([before, decided])).toEqual({
      source: "before-decisions",
      items: [
        {
          id: "D1",
          section: "deviation",
          text: "- **The cap is 65,000.** Bumped from 60,000.",
          decision: "(b), raise the cap to 70,000.",
        },
      ],
    });
  });

  it("strips the final body when every version already holds a decision", () => {
    expect(extractItems([decided])).toEqual({
      source: "stripped",
      items: [
        { id: "D1", section: "deviation", text: "- **The cap is 70,000.**", decision: "(b), raise the cap to 70,000." },
      ],
    });
  });

  it("strips the final body when the version before the decisions lists other Deviations", () => {
    const twoDecided = `${decided}\n- **A second one.**\n  Decided by Artem 2026-12-09: (a).`;
    expect(extractItems([before, twoDecided]).source).toBe("stripped");
  });

  it("takes Frozen-test items from the final body, since guard-git wants their approval from the start", () => {
    const frozen = "## Frozen-test exception\n\n- `test/a.test.ts`: renamed fake. Approved by Artem 2026-12-05: ok";
    const final = `${decided}\n\n${frozen}`;
    expect(extractItems([`${before}\n\n${frozen}`, final]).items.at(-1)).toEqual({
      id: "F1",
      section: "frozen",
      text: "- `test/a.test.ts`: renamed fake.",
      decision: "ok",
    });
  });

  it("names no source when the PR has no Deviation", () => {
    expect(extractItems([body("## Deviations\n\nnone")])).toEqual({ source: "none", items: [] });
  });
});

describe("parseDecisions: edges the backtest's bodies hold (#587)", () => {
  it("drops a template comment and a none bullet", () => {
    const section = "## Deviations\n\n<!-- `none`, or one bullet per value -->\n- none";
    expect(parseDecisions(body(section))).toEqual([]);
  });

  it("keeps the lines after an approval at the end of a sentence, and after an own-line decision", () => {
    const frozen =
      "## Frozen-test exception\n\n- `test/a.test.ts`: renamed fake. Approved by Artem 2026-12-05: ok\n  The fake kept its port.";
    const deviation =
      "## Deviations\n\n- **A cap.**\n  - Decided by Artem 2026-12-09: (a).\n  - Implemented in abc1234.";
    expect(parseDecisions(body(deviation, frozen)).map(({ text }) => text)).toEqual([
      "- **A cap.**\n  - Implemented in abc1234.",
      "- `test/a.test.ts`: renamed fake.\n  The fake kept its port.",
    ]);
  });

  it("reads a bold marker and a marker with no space after its colon", () => {
    const section =
      "## Deviations\n\n- **A.**\n  **Decided by Artem 2026-12-10:** (b), raise it\n- **B.**\n  Decided by Artem 2026-12-10:(a) keep both";
    expect(parseDecisions(body(section)).map(({ decision }) => decision)).toEqual(["(b), raise it", "(a) keep both"]);
  });

  it("leaves the decision key out of an undecided item", () => {
    expect(parseDecisions(body("## Deviations\n\n- **A limit of 50.**"))[0]).not.toHaveProperty("decision");
  });
});

describe("classifyDecision: quoting and spacing (#587)", () => {
  it.each([
    ['"2 a".', "accept"],
    ["**(b)**", "override"],
    [" a ", "accept"],
    ["«1 b»", "override"],
  ])("reads %j as %s", (text, outcome) => {
    expect(classifyDecision(text)).toBe(outcome);
  });
});

describe("extractItems: versions that do not line up (#587)", () => {
  const twoUndecided = body("## Deviations\n\n- **A.**\n- **B.**");
  const oneDecided = body("## Deviations\n\n- **A.**\n  Decided by Artem 2026-12-09: (a).\n- **B.**");
  const bothDecided = body(
    "## Deviations\n\n- **A, final.**\n  Decided by Artem 2026-12-09: (a).\n- **B, final.**\n  Decided by Artem 2026-12-09: (b).",
  );

  it("passes over a version with some decisions to the last one with none", () => {
    expect(extractItems([twoUndecided, oneDecided, bothDecided]).items.map(({ text }) => text)).toEqual([
      "- **A.**",
      "- **B.**",
    ]);
  });

  it("strips the final body when the only earlier version already has a decision", () => {
    expect(extractItems([oneDecided, bothDecided]).source).toBe("stripped");
  });

  it("finds the version before the decisions in a PR whose Frozen-test items were approved from the start", () => {
    const frozen = "## Frozen-test exception\n\n- `test/a.test.ts`: renamed fake. Approved by Artem 2026-12-05: ok";
    expect(extractItems([`${twoUndecided}\n\n${frozen}`, `${bothDecided}\n\n${frozen}`]).source).toBe(
      "before-decisions",
    );
  });

  it("reads no item from no version", () => {
    expect(extractItems([])).toEqual({ source: "none", items: [] });
  });
});

describe("parseDecisions: a comment inside an item (#587)", () => {
  it("leaves the comment out of the item's text", () => {
    expect(parseDecisions(body("## Deviations\n\n- **A cap.** <!-- the template's hint -->"))[0]?.text).toBe(
      "- **A cap.**",
    );
  });
});

// the classifier reads an item's text, so Artem's kind of change must not stay in it (#600)
describe("parseDecisions: Artem's kind of change (#600)", () => {
  it.each([
    ["inside a sentence", "- `a.test.ts`: Approved by Artem 2026-12-13: kind 2 the RED guessed the tag"],
    ["with a colon after it", "- `a.test.ts`: Approved by Artem 2026-12-13: kind 2: the RED guessed the tag"],
    ["after a bold label", "- `a.test.ts`: **Approved by Artem 2026-12-13:** kind 2 the RED guessed the tag"],
  ])("keeps the reason and drops the kind written %s", (_label, item) => {
    const [parsed] = parseDecisions(body(`## Frozen-test exception\n\n${item}`));
    expect(parsed?.text).not.toContain("kind");
    expect(parsed?.text).toContain("the RED guessed the tag");
  });

  it("keeps the bold label's markers around the dropped kind", () => {
    const item = "- `a.test.ts`: **Approved by Artem 2026-12-13:** kind 2 the RED guessed the tag";
    expect(parseDecisions(body(`## Frozen-test exception\n\n${item}`))[0]?.text).toBe(
      "- `a.test.ts`: **** the RED guessed the tag",
    );
  });

  it("leaves a Deviation's words after its decision marker as they are", () => {
    expect(
      parseDecisions(body("## Deviations\n\n- Cache: Decided by Artem 2026-12-13: kind 2 of eviction stays"))[0]?.text,
    ).toBe("- Cache: kind 2 of eviction stays");
  });

  it("keeps the kind in the decision", () => {
    const item = "- `a.test.ts`: Approved by Artem 2026-12-13: kind 2 the RED guessed the tag";
    expect(parseDecisions(body(`## Frozen-test exception\n\n${item}`))[0]?.decision).toBe(
      "kind 2 the RED guessed the tag",
    );
  });
});

/** The items of a body whose `## Deviations` section is `section`. */
const itemsOf = (section: string) => parseDecisions(body(`## Deviations\n\n${section}`));

describe("parseDecisions: a marker quoted in a code span (#603)", () => {
  const QUOTED = "`Decided by Artem 2026-01-01: ok`";

  it.each([
    `- **A cap.** The doc shows ${QUOTED}.`,
    `- **A cap.** The doc shows \`${QUOTED}\`.`,
    "- **A cap.** The doc shows `Approved by Artem 2026-01-01: kind 2`.",
    `- **A cap.**\n  - The form:\n    ${QUOTED}`,
  ])("keeps the quoted marker in the text and reads no decision: %j", (item) => {
    expect(itemsOf(item)).toEqual([{ id: "D1", section: "deviation", text: item }]);
  });

  it("reads the real decision after a quoted marker on one line", () => {
    expect(itemsOf(`- **A cap.** Not ${QUOTED}. Decided by Artem 2026-12-13: (a)`)).toEqual([
      { id: "D1", section: "deviation", text: `- **A cap.** Not ${QUOTED}.`, decision: "(a)" },
    ]);
  });

  it("reads decision words that are only a code span", () => {
    expect(itemsOf("- **A cap.**\n  Decided by Artem 2026-12-13: `a`")).toEqual([
      { id: "D1", section: "deviation", text: "- **A cap.**", decision: "`a`" },
    ]);
  });
});

describe("parseDecisions: a comment quoted in a code span (#603)", () => {
  it("keeps the quoted comments in the text and reads the decision between them", () => {
    const item = "- **A cap.** The `<!-- a -->` form. Decided by Artem 2026-12-13: (a), keep `<!-- b -->`";
    expect(itemsOf(item)).toEqual([
      {
        id: "D1",
        section: "deviation",
        text: "- **A cap.** The `<!-- a -->` form.",
        decision: "(a), keep `<!-- b -->`",
      },
    ]);
  });
});

describe("parseDecisions: a marker quoted in a fenced block (#604)", () => {
  const Q = "Decided by Artem 2026-01-01: ok";

  it.each([
    ["indented inside the item", ["- **A cap.**", "  ```", `  ${Q}`, "  ```"]],
    ["of tildes", ["- **A cap.**", "  ~~~", `  ${Q}`, "  ~~~"]],
    ["at column 0", ["- **A cap.**", "```", Q, "```"]],
    ["at column 0 with list lines", ["- **A cap.**", "```md", "- x", `- ${Q}`, "```"]],
    ["that is never closed", ["- **A cap.**", "  ```", `  ${Q}`]],
    ["closed by a longer line", ["- **A cap.**", "```", Q, "````"]],
    ["that holds a comment", ["- **A cap.**", "  ```", "  <!-- a -->", "  ```"]],
  ])("keeps a fence %s in the text and reads no decision", (_label, lines) => {
    const item = lines.join("\n");
    expect(itemsOf(item)).toEqual([{ id: "D1", section: "deviation", text: item }]);
  });

  it("reads the real decision below a fence that quotes one", () => {
    const item = `- **A cap.**\n  \`\`\`\n  ${Q}\n  \`\`\``;
    expect(itemsOf(`${item}\n  Decided by Artem 2026-12-13: (a)`)).toEqual([
      { id: "D1", section: "deviation", text: item, decision: "(a)" },
    ]);
  });

  it("keeps the items below a fence that is never closed, with no decision", () => {
    expect(itemsOf(`- **A.**\n  \`\`\`\n  x\n- **B.** ${Q}`)).toEqual([
      { id: "D1", section: "deviation", text: "- **A.**\n  ```\n  x" },
      { id: "D2", section: "deviation", text: `- **B.** ${Q}` },
    ]);
  });

  it("does not close a fence of one item with the opener in the next", () => {
    const second = `- **B.**\n  \`\`\`\n  ${Q}\n  \`\`\``;
    expect(itemsOf(`- **A.**\n  \`\`\`\n  x\n${second}`)).toEqual([
      { id: "D1", section: "deviation", text: "- **A.**\n  ```\n  x" },
      { id: "D2", section: "deviation", text: second },
    ]);
  });

  it("keeps a numbered item below a fence that is never closed", () => {
    const texts = itemsOf("- **A.**\n  ```\n  x\n10. **B.**").map(({ text }) => text);
    expect(texts).toEqual(["- **A.**\n  ```\n  x", "10. **B.**"]);
  });

  it("keeps an item below a fence that is never closed above the first item", () => {
    expect(itemsOf("```\n\n- **A.**")).toEqual([{ id: "D1", section: "deviation", text: "- **A.**" }]);
  });
});

describe("parseDecisions: a none bullet (#604)", () => {
  it("reads no item from a `- none` bullet followed by another section", () => {
    expect(parseDecisions(body("## Deviations\n\n- none", "## Test plan\n\n- ran"))).toEqual([]);
  });
});

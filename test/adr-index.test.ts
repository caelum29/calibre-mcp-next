// docs/adr/README.md is the index agents read first to find the decision for an area. A hand-kept
// index drifts, so this test holds it to the ADR files: one row per file, linked by file name,
// with the file's own `# ` heading and frontmatter `status`.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

interface AdrEntry {
  file: string;
  title: string;
  status: string;
}

// oxfmt pads table cells to align the columns, so cells are matched with their padding.
const ROW = /^\|\s*\[(\d{4})\]\(([^)]+)\)\s*\|\s*(.+?)\s*\|\s*(\w+)\s*\|$/;

function indexEntries(markdown: string): AdrEntry[] {
  return markdown.split("\n").flatMap((line) => {
    const match = ROW.exec(line);
    return match ? [{ file: match[2] ?? "", title: match[3] ?? "", status: match[4] ?? "" }] : [];
  });
}

function adrEntry(file: string, markdown: string): AdrEntry {
  const title = /^# (.+)$/m.exec(markdown)?.[1] ?? "";
  const status = /^status: (\w+)$/m.exec(markdown)?.[1] ?? "";
  return { file, title, status };
}

describe("indexEntries", () => {
  it("reads a row's file, title and status", () => {
    const row = "| [0002](0002-writes.md) | Write through `HTTP`, never spawn | accepted |";
    expect(indexEntries(row)).toEqual([
      { file: "0002-writes.md", title: "Write through `HTTP`, never spawn", status: "accepted" },
    ]);
  });

  it("reads a row whose cells oxfmt padded", () => {
    const row = "| [0002](0002-writes.md)   | Write through HTTP     | accepted |";
    expect(indexEntries(row)).toEqual([{ file: "0002-writes.md", title: "Write through HTTP", status: "accepted" }]);
  });

  it("skips the header, the separator and prose", () => {
    expect(indexEntries("# ADRs\n\n| ADR | Decision | Status |\n| --- | --- | --- |\nAdd a row.")).toEqual([]);
  });
});

describe("adrEntry", () => {
  it("takes the title from the first heading and the status from the frontmatter", () => {
    const adr = "---\nstatus: accepted\ndate: 2026-11-25\n---\n\n# Test first\n\n## Context";
    expect(adrEntry("0014-test-first.md", adr)).toEqual({
      file: "0014-test-first.md",
      title: "Test first",
      status: "accepted",
    });
  });
});

// An agent can write an ADR as `accepted` that Artem never saw (ADR-0034, retro 12, #247). From this
// number on, an accepted ADR names who decided it; older ADRs were written before the rule.
const FIRST_ADR_NAMING_ITS_DECISION = 36;
const DECIDED = /decided with artem|asked for in \[?#\d+/i;

/** Why an accepted ADR from FIRST_ADR_NAMING_ITS_DECISION on does not count as decided, or undefined. */
function undecidedProblem(file: string, markdown: string): string | undefined {
  const number = Number(file.slice(0, 4));
  if (number < FIRST_ADR_NAMING_ITS_DECISION || adrEntry(file, markdown).status !== "accepted") return undefined;
  if (DECIDED.test(markdown)) return undefined;
  return `docs/adr/${file} is accepted but names no decision: an ADR an agent writes on its own stays \`status: proposed\`, in the README row too, until Artem accepts it. Then add the line "Decided with Artem on <date>, …" (or "Asked for in #N") and set \`status: accepted\``;
}

const adr = (status: string, body: string) => `---\nstatus: ${status}\ndate: 2026-12-01\n---\n\n# A rule\n\n${body}\n`;

describe("undecidedProblem", () => {
  it("fails an accepted ADR numbered 0036 or higher that names no decision", () => {
    expect(undecidedProblem("0036-a-rule.md", adr("accepted", "Decided in #34."))).toMatch(
      /^docs\/adr\/0036-a-rule\.md is accepted but names no decision: .*status: proposed/,
    );
  });

  it.each([
    "Decided with Artem on 2026-12-01, in the triage of #247.",
    "decided WITH artem in #250",
    "Asked for in #247.",
    "Asked for in [#247](https://github.com/caelum29/calibre-mcp-next/issues/247).",
  ])("passes an accepted ADR that says %j", (line) => {
    expect(undecidedProblem("0040-a-rule.md", adr("accepted", line))).toBeUndefined();
  });

  it("passes a proposed ADR with no decision line", () => {
    expect(undecidedProblem("0036-a-rule.md", adr("proposed", "Decided in #34."))).toBeUndefined();
  });

  it.each(["0035-a-rule.md", "0001-a-rule.md"])("passes %s, written before the rule", (file) => {
    expect(undecidedProblem(file, adr("accepted", "Decided in #34."))).toBeUndefined();
  });
});

describe("docs/adr/README.md", () => {
  const DIR = join(import.meta.dirname, "..", "docs", "adr");

  it("lists every ADR once, with its own title and status", () => {
    const adrs = readdirSync(DIR)
      .filter((file) => /^\d{4}-.+\.md$/.test(file))
      .toSorted()
      .map((file) => adrEntry(file, readFileSync(join(DIR, file), "utf8")));
    const index = indexEntries(readFileSync(join(DIR, "README.md"), "utf8"));
    expect(
      index,
      "docs/adr/README.md: give every ADR one row `| [NNNN](file.md) | <its # heading> | <its status> |`, in number order",
    ).toEqual(adrs);
  });

  it("has every accepted ADR from 0036 on name who decided it", () => {
    const problems = readdirSync(DIR)
      .filter((file) => /^\d{4}-.+\.md$/.test(file))
      .flatMap((file) => undecidedProblem(file, readFileSync(join(DIR, file), "utf8")) ?? []);
    expect(problems).toEqual([]);
  });
});

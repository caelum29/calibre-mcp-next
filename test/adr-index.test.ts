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
});

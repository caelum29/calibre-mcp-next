// The exact text of a calibre_manage_virtual_libraries list and rename (#500): every line the model reads.
import { describe, expect, it } from "vitest";
import { formatVirtualLibraries } from "../../../src/domain/write/virtual-library-text.js";
import type { VirtualLibraryRenamed } from "../../../src/domain/write/virtual-library-report.js";

const RUST = 'tags:"=Rust"';
const unfenced = (value: string) => value;
const linesOf = (report: Parameters<typeof formatVirtualLibraries>[0]) =>
  formatVirtualLibraries(report, unfenced).split("\n");

const renamed: VirtualLibraryRenamed = {
  outcome: "renamed",
  libraryId: "Books",
  name: "Rust",
  newName: "Go",
  expression: RUST,
  references: { savedSearches: [], virtualLibraries: [] },
  confirmedByReRead: false,
};

describe("formatVirtualLibraries list", () => {
  it("counts one Virtual library and says nothing about unknown counts", () => {
    const virtualLibraries = [{ name: "Rust", expression: RUST, bookCount: 3 }];
    expect(linesOf({ outcome: "listed", libraryId: "Books", virtualLibraries })).toEqual([
      "Library Books has 1 Virtual library (listed):",
      `- "Rust", 3 Books: ${RUST}`,
    ]);
  });

  it("says what an unknown count means when one of several has one", () => {
    const virtualLibraries = [
      { name: "Rust", expression: RUST, bookCount: 1 },
      { name: "Broken", expression: 'vl:"Removed"', bookCount: "unknown" as const },
    ];
    expect(linesOf({ outcome: "listed", libraryId: "Books", virtualLibraries })).toEqual([
      "Library Books has 2 Virtual libraries (listed):",
      `- "Rust", 1 Book: ${RUST}`,
      '- "Broken", Book count unknown: vl:"Removed"',
      "Calibre cannot run an expression whose count is unknown: save it again under the same name to fix it.",
    ]);
  });
});

describe("formatVirtualLibraries rename", () => {
  const head = [
    'The Virtual library "Rust" of Library Books is renamed to "Go".',
    `Its expression: ${RUST}`,
    'Pick its Books with vl:"Go" in any search expression.',
  ];

  it("says so when nothing names the old name", () => {
    expect(linesOf(renamed)).toEqual([
      ...head,
      "No Saved search or Virtual library names the old name in its expression.",
    ]);
  });

  it("names what still uses the old name and what to write instead", () => {
    const references = { savedSearches: ["Fresh"], virtualLibraries: ["Systems"] };
    expect(linesOf({ ...renamed, references })).toEqual([
      ...head,
      'These still name vl:"Rust" in their expression, so Calibre can no longer run them. Save each again with vl:"Go":',
      '- Saved searches: "Fresh"',
      '- Virtual libraries: "Systems"',
    ]);
  });
});

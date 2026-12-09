// What the mutation run of #460 showed the first tests left open: the words of each outcome, the
// stored ISBN line, one candidate or several, and the label wording of a candidate.
import { describe, expect, it } from "vitest";
import { UNTRUSTED_FENCE_LEGEND, untrustedFence } from "../../../src/domain/book-text/untrusted-fence.js";
import type { IsbnFinding } from "../../../src/domain/curation/isbn-finding.js";
import { formatIsbnFinding, writesOffNoteOf } from "../../../src/domain/curation/isbn-finding-text.js";

const fence = untrustedFence("a".repeat(32));
const ISBN = "9780306406157";

const finding = (over: Partial<IsbnFinding> = {}): IsbnFinding => ({
  libraryId: "My_Books",
  bookId: 7,
  title: "Dune",
  format: "epub",
  storedIsbn: null,
  candidates: [],
  outcome: "no_isbn_in_text",
  proposal: null,
  writesOff: false,
  ...over,
});

describe("formatIsbnFinding", () => {
  it("names the Book, its Format and the number of candidates", () => {
    const one = finding({ candidates: [{ isbn: ISBN, labeled: true, snippet: "x" }] });
    expect(formatIsbnFinding(one, fence).split("\n")[0]).toBe(
      'Book 7 "Dune" (Library My_Books, epub): 1 ISBN candidate in the text.',
    );
    expect(formatIsbnFinding(finding({ format: null }), fence).split("\n")[0]).toBe(
      'Book 7 "Dune" (Library My_Books): 0 ISBN candidates in the text.',
    );
  });

  it("says no more than the outcome when there is no candidate, stored ISBN or note", () => {
    expect(formatIsbnFinding(finding({ outcome: "already_stored" }), fence).split("\n")).toEqual([
      'Book 7 "Dune" (Library My_Books, epub): 0 ISBN candidates in the text.',
      "Outcome: already_stored. The Book already stores the ISBN its text prints: nothing to change.",
    ]);
  });

  it("shows the stored ISBN, and the fenced snippet after the label wording of each candidate", () => {
    const text = formatIsbnFinding(
      finding({
        storedIsbn: "9780132350884",
        candidates: [
          { isbn: ISBN, labeled: true, snippet: "ISBN 9780306406157" },
          { isbn: "0132350882", labeled: false, snippet: "barcode" },
        ],
      }),
      fence,
    );
    expect(text.split("\n")[1]).toBe("Stored ISBN: 9780132350884.");
    expect(text).toContain(UNTRUSTED_FENCE_LEGEND);
    expect(text).toContain(`1. ${ISBN} (after an "ISBN" label):\n${fence.wrap("ISBN 9780306406157")}`);
    expect(text).toContain(`2. 0132350882 (no label):\n${fence.wrap("barcode")}`);
    expect(text).toContain("2 ISBN candidates in the text.");
  });

  it.each([
    ["already_stored", "Outcome: already_stored. The Book already stores the ISBN its text prints: nothing to change."],
    ["no_text_layer", "Outcome: no_text_layer. The epub file has no text layer to read"],
    ["no_readable_format", "Outcome: no_readable_format. The Book has no Format this server can read the text of"],
    ["out_of_time", "Outcome: out_of_time. Reading the text took longer than 30 seconds"],
    ["no_isbn_in_text", "Outcome: no_isbn_in_text. No ISBN is printed in the text that was read"],
  ] as const)("says what %s means", (outcome, words) => {
    expect(formatIsbnFinding(finding({ outcome }), fence)).toContain(words);
  });

  it("gives the call that applies a proposal, and says writes are off only then", () => {
    const proposal = { changes: { identifiers: { isbn: ISBN } } };
    const on = finding({ outcome: "proposal", proposal });
    expect(formatIsbnFinding(on, fence)).toContain(
      `Outcome: proposal. Apply: calibre_update_book with book_id 7, identifiers {"isbn":"${ISBN}"}.`,
    );
    expect(formatIsbnFinding(on, fence).split("\n")).toHaveLength(2);
    expect(formatIsbnFinding({ ...on, writesOff: true }, fence).split("\n")).toHaveLength(3);
    expect(writesOffNoteOf(on)).toBeNull();
    expect(writesOffNoteOf({ ...on, writesOff: true })).toContain("CALIBRE_MCP_ENABLE_WRITE");
    expect(writesOffNoteOf(finding({ writesOff: true }))).toBeNull();
  });
});

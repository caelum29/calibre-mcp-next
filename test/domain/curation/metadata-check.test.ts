// Domain seam: the Metadata checks ported from the Old server (#458): missing Fields, a raw file name
// as title, suspect authors, an author sort that does not follow its authors, and series gaps. The
// Old server's quality-check tests, adapted (ADR-0017): identifiers no longer count as missing.
import { describe, expect, it } from "vitest";
import {
  METADATA_CHECKS,
  runMetadataChecks,
  type CheckedBook,
  type MetadataCheck,
} from "../../../src/domain/curation/metadata-check.js";

function book(over: Partial<CheckedBook> = {}): CheckedBook {
  return {
    id: 1,
    title: "Good Title",
    authors: ["Real Author"],
    authorSort: "Author, Real",
    identifiers: { isbn: "9780306406157" },
    tags: ["t"],
    publisher: "P",
    published: "2020-01-01",
    ...over,
  };
}

const run = (books: CheckedBook[], checks: readonly MetadataCheck[] = METADATA_CHECKS, narrowed = false) =>
  runMetadataChecks(books, { checks, narrowed });
const checksOf = (books: CheckedBook[]) => run(books).map((issue) => issue.check);

describe("runMetadataChecks", () => {
  it("names every check in the order a run lists its issues", () => {
    expect(METADATA_CHECKS).toEqual([
      "missing_metadata",
      "no_isbn",
      "isbn_invalid",
      "isbn_not_13",
      "raw_filename_title",
      "authors_suspect",
      "author_sort_mismatch",
      "series_gaps",
    ]);
  });

  it("flags nothing on a fully-populated book", () => {
    expect(run([book()])).toEqual([]);
  });

  it("honors the checks filter", () => {
    const issues = run([book({ title: "12345", identifiers: {} })], ["raw_filename_title"]);
    expect(issues.map((issue) => issue.check)).toEqual(["raw_filename_title"]);
  });

  it("still flags an invalid ISBN but not a valid one", () => {
    expect(checksOf([book({ identifiers: { isbn: "9780306406158" } })])).toContain("isbn_invalid");
    expect(checksOf([book({ identifiers: { isbn: "9780306406157" } })])).not.toContain("isbn_invalid");
  });
});

const missing = (over: Partial<CheckedBook>) => run([book(over)], ["missing_metadata"]);

describe("missing_metadata", () => {
  it("aggregates the missing Fields into one warning, with advice only", () => {
    const issues = missing({ authors: ["Unknown"], publisher: undefined, tags: [], published: undefined });
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({
      check: "missing_metadata",
      severity: "warn",
      message: "Missing metadata: authors, pubdate, publisher, tags.",
      fix: { tool: null, changes: null },
    });
  });

  it("does not count identifiers: a Book without an ISBN is no_isbn", () => {
    expect(checksOf([book({ identifiers: {} })])).toEqual(["no_isbn"]);
  });

  it.each<[string, Partial<CheckedBook>]>([
    ["authors", { authors: [] }],
    ["authors", { authors: [""] }],
    ["authors", { authors: [" unknown "] }],
    ["authors", { authors: ["2007"] }],
    ["pubdate", { published: undefined }],
    ["publisher", { publisher: undefined }],
    ["tags", { tags: [] }],
  ])("names %s alone for %j", (field, over) => {
    expect(missing(over).map((issue) => issue.message)).toEqual([`Missing metadata: ${field}.`]);
  });

  it("is satisfied by one real author among junk ones", () => {
    expect(missing({ authors: ["2007", "Real Author"] })).toEqual([]);
  });
});

const titled = (title: string, authors?: string[]) => checksOf([book({ title, ...(authors && { authors }) })]);

describe("raw_filename_title", () => {
  it("flags a raw-filename title (digits, ASIN, extension)", () => {
    expect(titled("795731065")).toContain("raw_filename_title");
    expect(titled("B0CZS7H23N")).toContain("raw_filename_title");
    expect(titled("top.dvi")).toContain("raw_filename_title");
  });

  it("flags slugs, digit-pair ids, placeholders, and author-suffix titles (old #200)", () => {
    expect(titled("215479-01")).toContain("raw_filename_title");
    expect(titled("pro-vim-2014")).toContain("raw_filename_title");
    expect(titled("bdd-in-action")).toContain("raw_filename_title");
    expect(titled("Cover")).toContain("raw_filename_title");
    expect(titled("book (3)")).toContain("raw_filename_title");
    expect(titled("Go Design Patterns (Mario Castro Contreras)", ["Mario Castro Contreras"])).toContain(
      "raw_filename_title",
    );
    // Ordinary titles are not flagged.
    expect(titled("Head First Design Patterns")).not.toContain("raw_filename_title");
  });

  it("advises looking the Book up with calibre_lookup_metadata", () => {
    const [issue] = run([book({ title: "795731065" })], ["raw_filename_title"]);
    expect(issue).toMatchObject({
      severity: "warn",
      fix: {
        advice: "Run calibre_lookup_metadata with this book_id: it looks the Book up online and proposes its title.",
        tool: null,
        changes: null,
      },
    });
  });
});

const suspect = (authors: string[]) => run([book({ authors, authorSort: undefined })], ["authors_suspect"]);

describe("authors_suspect (old #201)", () => {
  it("flags a glued multi-person author string, naming the value and the rule", () => {
    const [issue] = suspect(["Petre, Marian,Hoek, André van der,Quach, Yen"]);
    expect(issue).toMatchObject({ check: "authors_suspect", severity: "warn", bookId: 1 });
    expect(issue?.message).toContain("Petre, Marian,Hoek, André van der,Quach, Yen");
    expect(issue?.fix).toMatchObject({ tool: null, changes: null });
    expect(issue?.fix.advice).toContain("one person per author, First Last");
  });

  it("flags a year-only author", () => {
    expect(suspect(["2007"]).map((issue) => issue.check)).toEqual(["authors_suspect"]);
  });

  it("flags a semicolon-suffixed author", () => {
    expect(suspect(["PRESSMAN;"]).map((issue) => issue.check)).toEqual(["authors_suspect"]);
  });

  it("raises one issue per book even with several suspect authors", () => {
    const issues = suspect(["2007", "Jez Humble, Joanne Molesky"]);
    expect(issues).toHaveLength(1);
    expect(issues[0]?.message).toBe(
      'Suspect author value(s): "2007" (no letters (a year or number from the filename)); ' +
        '"Jez Humble, Joanne Molesky" (several people glued together or an unflipped "Last, First").',
    );
  });

  it("does not flag ordinary names or the Unknown placeholder", () => {
    expect(suspect(["Paul Graham", "André van der Hoek", "Unknown"])).toEqual([]);
  });

  it("runs as part of the default check set", () => {
    expect(checksOf([book({ authors: ["2007"], authorSort: undefined })])).toContain("authors_suspect");
  });

  it("counts a year-only author as missing authors in missing_metadata", () => {
    const [missing] = run([book({ authors: ["2007"], authorSort: undefined })], ["missing_metadata"]);
    expect(missing?.message).toBe("Missing metadata: authors.");
  });

  it("does not run when another check is requested explicitly", () => {
    expect(run([book({ authors: ["2007"], authorSort: undefined })], ["isbn_invalid"])).toEqual([]);
  });
});

const sorted = (over: Partial<CheckedBook>) => run([book(over)], ["author_sort_mismatch"]);

describe("author_sort_mismatch", () => {
  it("flags an author_sort mismatch", () => {
    expect(checksOf([book({ authorSort: "Wrong, Name" })])).toContain("author_sort_mismatch");
    expect(checksOf([book({ authorSort: "Author, Real" })])).not.toContain("author_sort_mismatch");
  });

  it("is info, carries the expected author sort and asks to verify it; no tool applies it", () => {
    const [issue] = sorted({ authors: ["Steve Klabnik", "Carol Nichols"], authorSort: "Steve Klabnik" });
    expect(issue).toMatchObject({
      severity: "info",
      message: 'author_sort "Steve Klabnik" differs from "Klabnik, Steve & Nichols, Carol".',
      fix: { tool: null, changes: { authorSort: "Klabnik, Steve & Nichols, Carol" } },
    });
    expect(issue?.fix.advice).toMatch(/^Verify/);
    expect(issue?.fix.advice).toContain("calibre_update_book takes no author_sort");
  });

  it("ignores case and surrounding spaces", () => {
    expect(sorted({ authorSort: " author, REAL " })).toEqual([]);
  });

  it("says nothing of a Book with no stored author sort or no real author", () => {
    expect(sorted({ authorSort: undefined })).toEqual([]);
    expect(sorted({ authorSort: "" })).toEqual([]);
    expect(sorted({ authors: ["Unknown"], authorSort: "Wrong, Name" })).toEqual([]);
  });
});

const volume = (id: number, index: number, name = "S"): CheckedBook => book({ id, series: { name, index } });
const gaps = (books: CheckedBook[], narrowed = false) => run(books, ["series_gaps"], narrowed);
const OUTSIDE = "This run checks only some Books, so a missing number may be a Book outside it.";

describe("series_gaps", () => {
  it("flags series gaps (missing + duplicate indices)", () => {
    const issues = gaps([volume(1, 1), volume(2, 3)]);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ severity: "info", fix: { tool: null, changes: null } });
    expect(issues[0]?.message).toBe('Series "S": missing index 2.');
    expect(gaps([volume(1, 2), volume(2, 2), volume(3, 2)])[0]?.message).toBe('Series "S": duplicate index 2.');
    expect(gaps([volume(1, 4), volume(2, 1), volume(3, 1)])[0]?.message).toBe(
      'Series "S": duplicate index 1; missing index 2, 3.',
    );
  });

  it("gives one issue per series, on its Book with the lowest id, by that id", () => {
    const books = [volume(9, 1, "B"), volume(7, 3, "B"), volume(8, 1, "A"), volume(2, 3, "A")];
    expect(gaps(books).map(({ bookId, message }) => [bookId, message])).toEqual([
      [2, 'Series "A": missing index 2.'],
      [7, 'Series "B": missing index 2.'],
    ]);
  });

  it("says nothing of a series with one Book, a full one or only fractions between", () => {
    expect(gaps([volume(1, 5)])).toEqual([]);
    expect(gaps([volume(1, 1), volume(2, 2)])).toEqual([]);
    expect(gaps([volume(1, 1), volume(2, 1.5), volume(3, 1.5), volume(4, 2)])).toEqual([]);
    expect(gaps([volume(1, 1.5), volume(2, 3)])).toEqual([]);
    expect(gaps([book({ id: 1 }), book({ id: 2 })])).toEqual([]);
  });

  it("warns on a narrowed run that a missing number may be a Book outside it", () => {
    expect(gaps([volume(1, 1), volume(2, 3)], true)[0]?.message).toBe(`Series "S": missing index 2. ${OUTSIDE}`);
  });

  it("does not warn of a Book outside the run for duplicates alone", () => {
    expect(gaps([volume(1, 2), volume(2, 2)], true)[0]?.message).toBe('Series "S": duplicate index 2.');
  });

  it("names the first 20 missing numbers and counts the rest", () => {
    const named = Array.from({ length: 20 }, (_, i) => i + 2).join(", ");
    expect(gaps([volume(1, 1), volume(2, 22)])[0]?.message).toBe(`Series "S": missing index ${named}.`);
    expect(gaps([volume(1, 1), volume(2, 20_240_101)])[0]?.message).toBe(
      `Series "S": missing index ${named} and 20240079 more.`,
    );
  });
});

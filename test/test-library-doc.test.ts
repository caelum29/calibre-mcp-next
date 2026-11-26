// docs/test-library.md lists the Test library Books for people; the /ajax/books recording owns the
// facts. The table drifted once (#17: Book 3's rating), so this test holds its factual columns to
// the recording. "Why it is there" stays free text.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { BOOK_IDS, LIBRARY, recordingFileName } from "./fakes/record-targets.js";

const WHERE = "docs/test-library.md";
const RECORDING = "the /ajax/books recording";
const ALL_BOOKS = `/ajax/books/${LIBRARY}?ids=${BOOK_IDS.join(",")}`;
const FIX =
  `${WHERE}: write each Book's row as ${RECORDING} has it (title, authors joined by " & ", Formats, ` +
  `rating or —); re-record only when the Test library itself changed`;

const RecordedBook = z.object({
  title: z.string(),
  authors: z.array(z.string()),
  formats: z.array(z.string()),
  rating: z.number().optional(),
});
type RecordedBook = z.infer<typeof RecordedBook>;
/** The /ajax/books body: Books by id. */
const RecordedBooks = z.record(z.string(), RecordedBook);
type RecordedBooks = z.infer<typeof RecordedBooks>;

const COLUMNS = ["Title", "Author(s)", "Formats", "Rating"] as const;
type Column = (typeof COLUMNS)[number];
type Facts = Record<Column, string>;

/** One disagreement: a cell that differs, or a Book that only one side lists. */
type Mismatch =
  | { kind: "cell"; id: number; column: Column; doc: string; recorded: string }
  | { kind: "only-in-doc"; id: number }
  | { kind: "only-in-recording"; id: number };

// oxfmt pads cells to align the columns; a Book row starts with its numeric id.
const BOOK_ROW = /^\|\s*(\d+)\s*\|(.*)\|$/;

/** The `## Books` section: the table and its notes, up to the next heading. */
function booksSection(markdown: string): string {
  const section = markdown.split(/^## Books$/m)[1];
  // A renamed heading would otherwise read as "every Book has no row" and point at the wrong cause.
  if (section === undefined) throw new Error(`${WHERE} has no "## Books" heading`);
  return section.split(/^#{2,3} /m)[0] ?? "";
}

/** Book rows of the doc's Books table, by id: the cells after id, in table order. */
function docRows(markdown: string): Map<number, Facts> {
  const rows = new Map<number, Facts>();
  for (const line of booksSection(markdown).split("\n")) {
    const match = BOOK_ROW.exec(line);
    if (!match) continue;
    const [title = "", authors = "", formats = "", rating = ""] = (match[2] ?? "").split("|").map((c) => c.trim());
    rows.set(Number(match[1]), { Title: title, "Author(s)": authors, Formats: formats, Rating: rating });
  }
  return rows;
}

/** The recorded Book written the way the doc writes it. */
function recordedFacts(book: RecordedBook): Facts {
  return {
    Title: book.title,
    "Author(s)": book.authors.join(" & "),
    Formats: book.formats.map((format) => format.toUpperCase()).join(" + "),
    Rating: book.rating ? String(book.rating) : "—",
  };
}

// The comparison rules. Every column is exact, with no shortening, apart from Formats: a set,
// case-insensitive, because Calibre's order of Formats says nothing.
const formatSet = (cell: string): string =>
  cell
    .split("+")
    .map((format) => format.trim().toLowerCase())
    .toSorted()
    .join(",");
const same = (column: Column, doc: string, recorded: string): boolean =>
  column === "Formats" ? formatSet(doc) === formatSet(recorded) : doc === recorded;

/** The mismatches of one row against its recorded Book, or the row alone when none is recorded. */
function rowMismatches(id: number, doc: Facts, book: RecordedBook | undefined): Mismatch[] {
  if (!book) return [{ kind: "only-in-doc", id }];
  const facts = recordedFacts(book);
  return COLUMNS.flatMap((column): Mismatch[] =>
    same(column, doc[column], facts[column])
      ? []
      : [{ kind: "cell", id, column, doc: doc[column], recorded: facts[column] }],
  );
}

/** Every disagreement between the doc's Books table and the recorded Books. */
function bookTableMismatches(markdown: string, recorded: RecordedBooks): Mismatch[] {
  const rows = docRows(markdown);
  const inDoc = [...rows].flatMap(([id, doc]) => rowMismatches(id, doc, recorded[String(id)]));
  const notInDoc = Object.keys(recorded)
    .map(Number)
    .flatMap((id): Mismatch[] => (rows.has(id) ? [] : [{ kind: "only-in-recording", id }]));
  return [...inDoc, ...notInDoc];
}

/** A failure line that names the Book, the column and both values. */
function mismatchMessage(mismatch: Mismatch): string {
  const { id } = mismatch;
  if (mismatch.kind === "only-in-doc") return `${WHERE}: Book ${id} has a row, ${RECORDING} has no such Book`;
  if (mismatch.kind === "only-in-recording") return `${WHERE}: Book ${id} has no row, ${RECORDING} has it`;
  return `${WHERE}: Book ${id} ${mismatch.column} is "${mismatch.doc}", ${RECORDING} has "${mismatch.recorded}"`;
}

/** The parsed Books of the recording of `target`, found by the recorder's file name for it. */
function readRecordedBooks(target: string): RecordedBooks {
  const file = join(import.meta.dirname, "fixtures", "content-server", `${recordingFileName(target)}.json`);
  const { body } = z.object({ body: z.string() }).parse(JSON.parse(readFileSync(file, "utf8")));
  return RecordedBooks.parse(JSON.parse(body));
}

const DOC = readFileSync(join(import.meta.dirname, "..", WHERE), "utf8");
const RECORDED = readRecordedBooks(ALL_BOOKS);

/** The doc with one Book's row passed through `edit`. */
function editRow(id: number, edit: (row: string) => string): string {
  return DOC.split("\n")
    .map((line) => (line.startsWith(`| ${id} `) ? edit(line) : line))
    .join("\n");
}

describe("bookTableMismatches", () => {
  it("names the Book, the column and both values when a rating differs", () => {
    const doc = editRow(3, (row) => row.replace("| 5      |", "| 4      |"));
    expect(bookTableMismatches(doc, RECORDED)).toEqual([
      { kind: "cell", id: 3, column: "Rating", doc: "4", recorded: "5" },
    ]);
  });

  it("names the Book when the doc misses one of its Formats", () => {
    const doc = editRow(8, (row) => row.replace("| EPUB + PDF |", "| EPUB       |"));
    expect(bookTableMismatches(doc, RECORDED)).toEqual([
      { kind: "cell", id: 8, column: "Formats", doc: "EPUB", recorded: "EPUB + PDF" },
    ]);
  });

  it("accepts the recorded Formats in another order and case", () => {
    const doc = editRow(8, (row) => row.replace("| EPUB + PDF |", "| pdf + EPUB |"));
    expect(bookTableMismatches(doc, RECORDED)).toEqual([]);
  });

  it("finds a row whose Book is not in the recording", () => {
    const row = "| 99 | No Such Book | Nobody | EPUB | — | A row too many |";
    const doc = editRow(15, (last) => `${last}\n${row}`);
    expect(bookTableMismatches(doc, RECORDED)).toEqual([{ kind: "only-in-doc", id: 99 }]);
  });

  it("finds a recorded Book the table has no row for", () => {
    const doc = DOC.split("\n")
      .filter((line) => !line.startsWith("| 15 "))
      .join("\n");
    expect(bookTableMismatches(doc, RECORDED)).toEqual([{ kind: "only-in-recording", id: 15 }]);
  });

  it("refuses a doc without the Books heading", () => {
    expect(() => bookTableMismatches(DOC.replace("## Books", "## Volumes"), RECORDED)).toThrow('"## Books"');
  });
});

describe("mismatchMessage", () => {
  it("names the Book, the column, the doc value and the recorded value", () => {
    const message = mismatchMessage({ kind: "cell", id: 3, column: "Rating", doc: "4", recorded: "5" });
    expect(message).toBe('docs/test-library.md: Book 3 Rating is "4", the /ajax/books recording has "5"');
  });

  it("says which side has no row for the Book", () => {
    const messages = [
      mismatchMessage({ kind: "only-in-doc", id: 99 }),
      mismatchMessage({ kind: "only-in-recording", id: 15 }),
    ];
    expect(messages).toEqual([
      "docs/test-library.md: Book 99 has a row, the /ajax/books recording has no such Book",
      "docs/test-library.md: Book 15 has no row, the /ajax/books recording has it",
    ]);
  });
});

describe("docs/test-library.md", () => {
  it("lists every recorded Book with its recorded title, authors, Formats and rating", () => {
    expect(bookTableMismatches(DOC, RECORDED).map(mismatchMessage), FIX).toEqual([]);
  });
});

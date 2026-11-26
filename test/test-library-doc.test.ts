// docs/test-library.md lists the Test library Books for people; the /ajax/books recording owns the
// facts. The table drifted once (#17: Book 3's rating), so this test holds its factual columns to
// the recording. "Why it is there" stays free text.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { BOOK_IDS, LIBRARY, recordingFileName } from "./fakes/record-targets.js";

const RecordedBooks = z.record(
  z.string(),
  z.object({
    title: z.string(),
    authors: z.array(z.string()),
    formats: z.array(z.string()),
    rating: z.number().optional(),
  }),
);
type RecordedBooks = z.infer<typeof RecordedBooks>;

const COLUMNS = ["Title", "Author(s)", "Formats", "Rating"] as const;
type Column = (typeof COLUMNS)[number];
type Facts = Record<Column, string>;

/** One disagreement. `id` is a row with no recorded Book, or a recorded Book with no row. */
interface Mismatch {
  id: number;
  column: Column | "id";
  /** The doc's value; undefined when the doc has no row for the Book. */
  doc: string | undefined;
  /** The recorded value; undefined when the recording has no such Book. */
  recorded: string | undefined;
}

// oxfmt pads cells to align the columns; a Book row starts with its numeric id.
const BOOK_ROW = /^\|\s*(\d+)\s*\|(.*)\|$/;

/** The `## Books` section: the table and its notes, up to the next heading. */
const booksSection = (markdown: string): string => markdown.split(/^## Books$/m)[1]?.split(/^#{2,3} /m)[0] ?? "";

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
function recordedFacts(book: RecordedBooks[string]): Facts {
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
function rowMismatches(id: number, doc: Facts, book: RecordedBooks[string] | undefined): Mismatch[] {
  if (!book) return [{ id, column: "id", doc: String(id), recorded: undefined }];
  const facts = recordedFacts(book);
  return COLUMNS.flatMap((column) =>
    same(column, doc[column], facts[column]) ? [] : [{ id, column, doc: doc[column], recorded: facts[column] }],
  );
}

/** Every disagreement between the doc's Books table and the recorded Books. */
function bookTableMismatches(markdown: string, recorded: RecordedBooks): Mismatch[] {
  const rows = docRows(markdown);
  const inDoc = [...rows].flatMap(([id, doc]) => rowMismatches(id, doc, recorded[String(id)]));
  const notInDoc = Object.keys(recorded)
    .filter((key) => !rows.has(Number(key)))
    .map((key): Mismatch => ({ id: Number(key), column: "id", doc: undefined, recorded: key }));
  return [...inDoc, ...notInDoc];
}

const WHERE = "docs/test-library.md";
const RECORDING = "the /ajax/books recording";

/** A failure line that names the Book, the column and both values. */
function mismatchMessage({ id, column, doc, recorded }: Mismatch): string {
  if (recorded === undefined) return `${WHERE}: Book ${id} has a row, ${RECORDING} has no such Book`;
  if (doc === undefined) return `${WHERE}: Book ${id} has no row, ${RECORDING} has it`;
  return `${WHERE}: Book ${id} ${column} is "${doc}", ${RECORDING} has "${recorded}"`;
}

const DOC = readFileSync(join(import.meta.dirname, "..", "docs", "test-library.md"), "utf8");
const ALL_BOOKS = `/ajax/books/${LIBRARY}?ids=${BOOK_IDS.join(",")}`;
const RECORDED = readRecordedBody(ALL_BOOKS);

/** The parsed JSON body of the recording of `target`. */
function readRecordedBody(target: string): RecordedBooks {
  const file = join(import.meta.dirname, "fixtures", "content-server", `${recordingFileName(target)}.json`);
  const { body } = z.object({ body: z.string() }).parse(JSON.parse(readFileSync(file, "utf8")));
  return RecordedBooks.parse(JSON.parse(body));
}

/** The doc with one Book's row passed through `edit`. */
function editRow(id: number, edit: (row: string) => string): string {
  return DOC.split("\n")
    .map((line) => (line.startsWith(`| ${id} `) ? edit(line) : line))
    .join("\n");
}

describe("bookTableMismatches", () => {
  it("names the Book, the column and both values when a rating differs", () => {
    const doc = editRow(3, (row) => row.replace("| 5      |", "| 4      |"));
    expect(bookTableMismatches(doc, RECORDED)).toEqual([{ id: 3, column: "Rating", doc: "4", recorded: "5" }]);
  });

  it("names the Book when the doc misses one of its Formats", () => {
    const doc = editRow(8, (row) => row.replace("| EPUB + PDF |", "| EPUB       |"));
    expect(bookTableMismatches(doc, RECORDED)).toEqual([
      { id: 8, column: "Formats", doc: "EPUB", recorded: "EPUB + PDF" },
    ]);
  });

  it("finds a row whose Book is not in the recording", () => {
    const row = "| 99 | No Such Book | Nobody | EPUB | — | A row too many |";
    const doc = editRow(15, (last) => `${last}\n${row}`);
    expect(bookTableMismatches(doc, RECORDED)).toEqual([{ id: 99, column: "id", doc: "99", recorded: undefined }]);
  });

  it("finds a recorded Book the table has no row for", () => {
    const doc = DOC.split("\n")
      .filter((line) => !line.startsWith("| 15 "))
      .join("\n");
    expect(bookTableMismatches(doc, RECORDED)).toEqual([{ id: 15, column: "id", doc: undefined, recorded: "15" }]);
  });
});

describe("mismatchMessage", () => {
  it("names the Book, the column, the doc value and the recorded value", () => {
    const message = mismatchMessage({ id: 3, column: "Rating", doc: "4", recorded: "5" });
    expect(message).toBe('docs/test-library.md: Book 3 Rating is "4", the /ajax/books recording has "5"');
  });

  it("says which side has no row for the Book", () => {
    const messages = [
      mismatchMessage({ id: 99, column: "id", doc: "99", recorded: undefined }),
      mismatchMessage({ id: 15, column: "id", doc: undefined, recorded: "15" }),
    ];
    expect(messages).toEqual([
      "docs/test-library.md: Book 99 has a row, the /ajax/books recording has no such Book",
      "docs/test-library.md: Book 15 has no row, the /ajax/books recording has it",
    ]);
  });
});

describe("docs/test-library.md", () => {
  it("lists every recorded Book with its recorded title, authors, Formats and rating", () => {
    expect(bookTableMismatches(DOC, RECORDED).map(mismatchMessage)).toEqual([]);
  });
});

// docs/test-library.md lists the Test library Books for people; the /ajax/books recording owns the
// facts. The table drifted once (#17: Book 3's rating), so this test holds its factual columns to
// the recording. "Why it is there" stays free text.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { toIsbn13 } from "../src/domain/book/isbn.js";
import type { CandidateBook } from "../src/domain/book/normalize.js";
import { duplicateGroups, pairVerdict } from "../src/domain/curation/duplicates.js";
import {
  ANNOTATION_NOTE_TARGETS,
  BOOK_IDS,
  LIBRARY,
  recordingFileName,
  type WriteTarget,
  writeRecordingName,
} from "./fakes/record-targets.js";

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

/** The JSON body of the recording named `name`, parsed with `schema`. */
function recordingJson<T>(name: string, schema: z.ZodType<T>): T {
  const file = join(import.meta.dirname, "fixtures", "content-server", `${name}.json`);
  return z.object({ json: schema }).parse(JSON.parse(readFileSync(file, "utf8"))).json;
}

/** The parsed Books of the recording of `target`, found by the recorder's file name for it. */
const readRecordedBooks = (target: string): RecordedBooks => recordingJson(recordingFileName(target), RecordedBooks);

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

// #177: the Annotations, Notes, data files and the quoted tag the Test library gained. Each table of
// the doc's "## Annotations, Notes and data files" section is held to the recordings that show it.
const EXTRAS = "## Annotations, Notes and data files";

/** The cells of each row of the table under `### <heading>` in the extras section, header and rule left out. */
function tableRows(markdown: string, heading: string): string[][] {
  const section = markdown.split(EXTRAS)[1];
  if (section === undefined) throw new Error(`${WHERE} has no "${EXTRAS}" heading`);
  const table = section.split(/^## /m)[0]?.split(`### ${heading}\n`)[1];
  if (table === undefined) throw new Error(`${WHERE} has no "### ${heading}" under "${EXTRAS}"`);
  return table
    .split(/^#{2,3} /m)[0]!
    .split("\n")
    .filter((line) => line.startsWith("|"))
    .slice(2)
    .map((line) =>
      line
        .slice(1, -1)
        .split("|")
        .map((cell) => cell.trim()),
    );
}

/** The JSON of the recording the recorder made for `write`, parsed with `schema`. */
const recordedJson = <T>(write: WriteTarget, schema: z.ZodType<T>): T =>
  recordingJson(writeRecordingName(write), schema);

/** The first Annotation and Note target whose JSON body starts with `args`, or the GET of `target`. */
function annotationNoteTarget(match: { args?: unknown[]; target?: string }): WriteTarget {
  const found = ANNOTATION_NOTE_TARGETS.find(({ target, body, server }) =>
    match.target
      ? target === match.target
      : server === undefined &&
        body !== undefined &&
        "json" in body &&
        JSON.stringify(body.json).startsWith(JSON.stringify(match.args).slice(0, -1)),
  );
  if (!found) throw new Error(`no Annotation or Note target ${JSON.stringify(match)}`);
  return found;
}

const Annotation = z.looseObject({
  book_id: z.number(),
  user_type: z.string(),
  user: z.string(),
  annotation: z.looseObject({ type: z.string(), notes: z.string().optional(), title: z.string().optional() }),
});
const AnnotationsOfBook = z.object({ result: z.tuple([z.literal(true), z.tuple([z.array(Annotation), z.unknown()])]) });

/** One Annotation as the doc writes it: Book, type, `<user type>:<user>`, its note or bookmark title. */
const annotationRow = ({ book_id, user_type, user, annotation }: z.infer<typeof Annotation>): string[] => [
  String(book_id),
  annotation.type,
  `${user_type}:${user}`,
  annotation.notes ?? annotation.title ?? "—",
];

const byRow = (rows: string[][]): string[] => rows.map((row) => row.join(" | ")).toSorted();

/** The recorded Annotations of the Books the Test library annotates, as doc rows. */
function recordedAnnotationRows(): string[][] {
  return ["id:8", "id:11"].flatMap((book) => {
    const recorded = recordedJson(annotationNoteTarget({ args: ["get", book] }), AnnotationsOfBook);
    return recorded.result[1][0].map(annotationRow);
  });
}

const NotesList = z.object({ result: z.tuple([z.literal(true), z.array(z.tuple([z.string(), z.string()]))]) });
const BookMetadata = z.looseObject({ data_files: z.record(z.string(), z.unknown()).optional() });
const DATA_FILE_BOOKS = [12, 8];

/** The data files the recorded `book-metadata` of each Book lists, as `[Book, file]` rows. */
function recordedDataFileRows(): string[][] {
  return DATA_FILE_BOOKS.flatMap((id) => {
    const target = `/interface-data/book-metadata/${id}?library_id=${LIBRARY}`;
    const { data_files: files = {} } = recordedJson(annotationNoteTarget({ target }), BookMetadata);
    return Object.keys(files).map((file) => [String(id), file]);
  });
}

describe("docs/test-library.md, Annotations, Notes and data files", () => {
  it("lists every recorded Annotation of Books 8 and 11 with its type, user and note", () => {
    const doc = tableRows(DOC, "Annotations").map((row) => row.slice(0, 4));
    expect(byRow(doc), `${WHERE}: write the Annotations table as the annotations recordings have it`).toEqual(
      byRow(recordedAnnotationRows()),
    );
  });

  it("lists every item that has a Note, by Category and item", () => {
    const recorded = recordedJson(annotationNoteTarget({ args: ["list"] }), NotesList).result[1];
    const doc = tableRows(DOC, "Notes").map((row) => row.slice(0, 2));
    expect(byRow(doc), `${WHERE}: write the Notes table as the notes list recording has it`).toEqual(byRow(recorded));
  });

  it("lists the data files the recorded Books have", () => {
    const doc = tableRows(DOC, "Data files").map((row) => row.slice(0, 2));
    expect(byRow(doc), `${WHERE}: write the Data files table as the book-metadata recordings have it`).toEqual(
      byRow(recordedDataFileRows()),
    );
  });

  it("names every recorded tag that holds a quote, as it is spelled", () => {
    const quoted = Object.values(
      recordingJson(recordingFileName(ALL_BOOKS), z.record(z.string(), z.looseObject({ tags: z.array(z.string()) }))),
    ).flatMap(({ tags }) => tags.filter((tag) => tag.includes('"')));
    expect(quoted).not.toEqual([]);
    for (const tag of quoted) expect(DOC, `${WHERE}: name the tag ${tag} in backticks`).toContain(`\`${tag}\``);
  });

  it("lists every recorded Annotation of the PDF of Book 12", () => {
    const recorded = recordedJson(annotationNoteTarget({ args: ["get", "id:12"] }), AnnotationsOfBook);
    const doc = tableRows(DOC, "Annotations of a long PDF").map((row) => row.slice(0, 4));
    expect(byRow(doc), `${WHERE}: write the Book 12 table as its annotations recording has it`).toEqual(
      byRow(recorded.result[1][0].map(annotationRow)),
    );
  });

  it("refuses a doc without the extras heading", () => {
    expect(() => tableRows(DOC.replace(EXTRAS, "## Extras"), "Notes")).toThrow(`"${EXTRAS}"`);
  });
});

// #397: one custom column of each Calibre type. The doc's "## Custom columns" table is held to the
// /interface-data/init field metadata (type, heading, Description) and the /ajax/books values.
const CUSTOM_COLUMNS = "## Custom columns";
const INIT = `/interface-data/init?library_id=${LIBRARY}`;
/** The Books the custom columns table has a value column for, in table order. */
const VALUE_BOOKS = [3, 4, 8, 9, 12];

const CustomField = z.looseObject({
  is_custom: z.literal(true),
  datatype: z.string(),
  name: z.string(),
  display: z.looseObject({ description: z.string().nullish() }),
});
const InitFields = z.object({
  field_metadata: z.record(z.string(), z.union([CustomField, z.looseObject({ is_custom: z.literal(false) })])),
});
const CustomValue = z.looseObject({ "#value#": z.unknown(), "#extra#": z.unknown().optional() });
const BooksUserMetadata = z.record(z.string(), z.looseObject({ user_metadata: z.record(z.string(), CustomValue) }));

/**
 * One recorded value as the doc writes it: `—` for none, a series name with its index in brackets
 * (`Classics [1]`), anything else as JSON writes it, strings without their quotes.
 */
function customValueCell(value: z.infer<typeof CustomValue>): string {
  const { "#value#": raw, "#extra#": index } = value;
  if (raw === null || raw === undefined) return "—";
  if (typeof raw !== "string") return JSON.stringify(raw);
  // only a series column carries #extra#: the Book's index in it
  return index === null || index === undefined ? raw : `${raw} [${String(index)}]`;
}

/** The recorded custom columns as doc rows: column, type, heading, Description, then a value per Book. */
function recordedCustomColumnRows(): string[][] {
  const fields = recordingJson(recordingFileName(INIT), InitFields).field_metadata;
  const books = recordingJson(recordingFileName(ALL_BOOKS), BooksUserMetadata);
  return Object.entries(fields).flatMap(([key, field]) => {
    if (!field.is_custom) return [];
    const { datatype, name, display } = CustomField.parse(field);
    const values = VALUE_BOOKS.map((id) => {
      const value = books[String(id)]?.user_metadata[key];
      if (!value) throw new Error(`the /ajax/books recording has no ${key} on Book ${id}`);
      return customValueCell(value);
    });
    return [[key, datatype, name, display.description || "—", ...values]];
  });
}

/** The rows of the doc's custom columns table, backticks taken off the cells. */
function docCustomColumnRows(markdown: string): string[][] {
  const section = markdown.split(new RegExp(`^${CUSTOM_COLUMNS}$`, "m"))[1];
  if (section === undefined) throw new Error(`${WHERE} has no "${CUSTOM_COLUMNS}" heading`);
  return section
    .split(/^#{2,3} /m)[0]!
    .split("\n")
    .filter((line) => line.startsWith("|"))
    .slice(2)
    .map((line) =>
      line
        .slice(1, -1)
        .split("|")
        .map((cell) => cell.trim().replaceAll("`", "")),
    );
}

describe("customValueCell", () => {
  it("writes a missing value as —, a series with its index, and numbers and booleans as JSON", () => {
    const cells = [
      { "#value#": null, "#extra#": null },
      { "#value#": "Classics", "#extra#": 1 },
      { "#value#": 9.99, "#extra#": null },
      { "#value#": false, "#extra#": null },
      { "#value#": "None", "#extra#": null },
    ].map(customValueCell);
    expect(cells).toEqual(["—", "Classics [1]", "9.99", "false", "None"]);
  });
});

describe("docs/test-library.md, Custom columns", () => {
  it("lists every recorded custom column with its type, heading, Description and values on Books 3, 4, 8, 9 and 12", () => {
    expect(
      byRow(docCustomColumnRows(DOC)),
      `${WHERE}: write the custom columns table as the /interface-data/init and /ajax/books recordings have it`,
    ).toEqual(byRow(recordedCustomColumnRows()));
  });

  it("has one column of each type the issue asked for, next to #shelf", () => {
    const types = recordedCustomColumnRows().map(([key, type]) => `${key} ${type}`);
    expect(types.toSorted()).toEqual([
      "#label composite",
      "#my_rating rating",
      "#owned bool",
      "#price float",
      "#progress int",
      "#read datetime",
      "#reading_list series",
      "#review comments",
      "#shelf text",
      "#status enumeration",
    ]);
  });

  it("refuses a doc without the custom columns heading", () => {
    expect(() => docCustomColumnRows(DOC.replace(CUSTOM_COLUMNS, "## Columns"))).toThrow(`"${CUSTOM_COLUMNS}"`);
  });
});

// #488: the Duplicate pairs the Test library gained for calibre_find_duplicates and calibre_merge_books.
// The recorded Books, run through the one Duplicate rule, give exactly these groups; the doc's
// "## Duplicate pairs" table names each, and the recordings show what makes each pair what it is.
const DUPLICATES = "## Duplicate pairs";

/** The Duplicate groups the tickets assert on: Book ids and the group's verdict. */
const EXPECTED_GROUPS = [
  { ids: [8, 16], verdict: "same" }, // ISBN only: Book 16 has Book 8's ISBN-10 under another title
  { ids: [12, 21], verdict: "same" }, // two PDFs of one open-licensed book
  { ids: [14, 17], verdict: "edition?" }, // no edition marker beside "- 2nd Edition"; Book 18 stays out
  { ids: [19, 20], verdict: "same" }, // Candide in French and in English
];

const CandidateRecords = z.record(
  z.string(),
  z.object({
    title: z.string(),
    authors: z.array(z.string()),
    identifiers: z.record(z.string(), z.string()),
    pubdate: z.string().nullish(),
    languages: z.array(z.string()),
    formats: z.array(z.string()),
  }),
);
const RECORDED_CANDIDATES = recordingJson(recordingFileName(ALL_BOOKS), CandidateRecords);

/** The recorded Books as the Duplicate rule reads them. */
const candidates = (): CandidateBook[] =>
  Object.entries(RECORDED_CANDIDATES).map(([id, { title, authors, identifiers, pubdate }]) => {
    const book: CandidateBook = { id: Number(id), title, authors, identifiers };
    if (pubdate) book.pubdate = pubdate;
    return book;
  });

/** The rows of the table under `## Duplicate pairs`: `[pair, Books, verdict, …]` cells. */
function duplicatePairRows(markdown: string): string[][] {
  const section = markdown.split(new RegExp(`^${DUPLICATES}$`, "m"))[1];
  if (section === undefined) throw new Error(`${WHERE} has no "${DUPLICATES}" heading`);
  return (section.split(/^## /m)[0] ?? "")
    .split("\n")
    .filter((line) => line.startsWith("|"))
    .slice(2)
    .map((line) =>
      line
        .slice(1, -1)
        .split("|")
        .map((cell) => cell.trim()),
    );
}

const recordedBook = (id: number): CandidateBook & { languages: string[]; formats: string[] } => {
  const book = candidates().find((candidate) => candidate.id === id);
  const record = RECORDED_CANDIDATES[String(id)];
  if (!book || !record) throw new Error(`${RECORDING} has no Book ${id}`);
  return { ...book, languages: record.languages, formats: record.formats };
};

const pdfSize = (id: number): number =>
  recordingJson(
    recordingFileName(`/ajax/book/${id}/${LIBRARY}`),
    z.object({ format_metadata: z.object({ pdf: z.object({ size: z.number() }) }) }),
  ).format_metadata.pdf.size;

const groups = (): { ids: number[]; verdict: string }[] =>
  duplicateGroups(candidates()).map(({ books, verdict }) => ({ ids: books.map((book) => book.id), verdict }));

describe("docs/test-library.md, Duplicate pairs", () => {
  it("gives the four Duplicate groups the find and merge tickets assert on, and no other", () => {
    expect(groups()).toEqual(EXPECTED_GROUPS);
  });

  it("lists each recorded group in the doc by its Book ids and verdict", () => {
    const recorded = groups().map(({ ids, verdict }) => `${ids.join(", ")} | ${verdict}`);
    const doc = duplicatePairRows(DOC).map(([, books, verdict]) => `${books} | ${verdict}`);
    expect(doc.toSorted(), `${WHERE}: write the Duplicate pairs table as the recorded Books group`).toEqual(
      recorded.toSorted(),
    );
  });

  it("makes the ISBN pair of Book 8's ISBN in its ISBN-10 form, under a title the same-work matcher misses", () => {
    const [isbn10, original] = [recordedBook(16), recordedBook(8)];
    expect(isbn10.identifiers.isbn).toHaveLength(10);
    expect(toIsbn13(isbn10.identifiers.isbn ?? "")).toBe(original.identifiers.isbn);
    expect(pairVerdict({ ...isbn10, identifiers: {} }, { ...original, identifiers: {} })).toBe("different");
  });

  it("keeps the other edition, Book 18, out of every group", () => {
    expect(recordedBook(18).title).toMatch(/1st Edition/);
    expect(groups().flatMap(({ ids }) => ids)).not.toContain(18);
  });

  it("makes the translation pair one title in two languages", () => {
    expect(recordedBook(19).title).toBe(recordedBook(20).title);
    expect(recordedBook(19).languages).not.toEqual(recordedBook(20).languages);
  });

  it("makes the PDF pair two PDFs of different sizes, and Book 12 alone keeps a data file", () => {
    expect(recordedBook(12).formats).toEqual(["pdf"]);
    expect(recordedBook(21).formats).toEqual(["pdf"]);
    expect(pdfSize(21)).not.toBe(pdfSize(12));
    expect(recordedDataFileRows().map(([book]) => book)).not.toContain("21");
  });

  it("refuses a doc without the Duplicate pairs heading", () => {
    expect(() => duplicatePairRows(DOC.replace(DUPLICATES, "## Pairs"))).toThrow(`"${DUPLICATES}"`);
  });
});

// Record targets of the writes the Content Server takes (ADR-0025): tags, adds, deletes and the
// `items` renames, each on a copy of the Test library. Lookups, Annotations and Notes have their own files.
import { buildEpub } from "../../fixtures/books/epub.js";
import { LIBRARY, type WriteTarget } from "./shared.js";

/**
 * The EPUB the recorder adds as a new Book (5553 bytes). Its entries are stored, not deflated, so
 * its bytes and their hash in the recording names do not depend on the zlib a machine has.
 */
export const PROBE_EPUB: Uint8Array<ArrayBuffer> = new Uint8Array(
  buildEpub({
    id: "write-probe",
    title: "Write Probe",
    author: "Probe Author",
    entries: (entries) => entries.map((entry) => ({ ...entry, deflate: false })),
  }),
);

/** Book 10's tags with only the case of Classic changed (#245). */
export const CASE_ONLY_TAGS = ["Fiction", "Detective", "Short stories", "classic"];

/** Book 10's series with only its case changed (#290). */
export const CASE_ONLY_SERIES = "sherlock holmes";

/** A language Calibre stores (eng), a 639-2/B code (ger) and a placeholder (und) (#290). */
export const MIXED_LANGUAGES = ["eng", "ger", "und"];

const PROBE_TAG_BODY = { changes: { tags: ["probe"] }, loaded_book_ids: [3] };
// `add-book/<job id>/<add duplicates>/<file name>`: Calibre echoes the job id, so each add has its own
const addProbe = (jobId: number): WriteTarget => ({
  method: "POST",
  target: `/cdb/add-book/${jobId}/n/write-probe.epub/${LIBRARY}`,
  body: { bytes: PROBE_EPUB },
});

const ITEMS = `/cdb/cmd/items/0?library_id=${LIBRARY}`;
const items = (...args: (string | string[] | null)[]): WriteTarget => ({
  method: "POST",
  target: ITEMS,
  body: { json: args },
});
// each reads Books no other GET names together, as a recording is named by its target alone
const booksAfter = (...ids: number[]): WriteTarget => ({
  method: "GET",
  target: `/ajax/books/${LIBRARY}?ids=${ids.join(",")}`,
});

// a Book's authors set through set-fields, to give the copy the Books a later write needs
const setAuthors = (id: number, authors: string[]): WriteTarget => ({
  method: "POST",
  target: `/cdb/set-fields/${id}/${LIBRARY}`,
  body: { json: { changes: { authors }, loaded_book_ids: [id] } },
});

/**
 * Calibre's `items` command (#240, ADR-0037), each change followed by the Books it did and did not
 * reach. They run on the Library the writes before them left, where Book 10 already has `classic`.
 */
export const ITEM_TARGETS: readonly WriteTarget[] = [
  // a rename, a merge into an existing tag (Book 11 has Fantasy) and a remove, on every Book
  items("rename", "tags", ["Open license"], "Open licence", null),
  booksAfter(12, 13, 14, 15),
  // #290: lastModified of the four renamed Books moved; Book 4, not yet written, kept its own
  booksAfter(4, 12, 13, 14, 15),
  items("rename", "tags", ["Science fiction"], "Fantasy", null),
  booksAfter(9, 11),
  items("remove", "tags", ["Textbook"], "", null),
  booksAfter(12, 13, 14),
  // a rename on the Books a search finds: Book 7, not Book 8
  items("rename", "tags", ["Fiction"], "Novel", 'tags:"=Christmas"'),
  booksAfter(7, 8),
  // a change of case, with a search (does Book 13 change too?) and without one
  items("rename", "tags", ["Mathematics"], "mathematics", "id:12"),
  booksAfter(12, 13),
  items("rename", "tags", ["Politics"], "politics", null),
  booksAfter(4),
  // a text custom column of one value
  items("rename", "#shelf", ["Detective shelf"], "Crime shelf", null),
  booksAfter(3, 10, 11),
  // a merge into an existing tag (History on Book 4) in another case
  items("rename", "tags", ["Romance"], "history", null),
  booksAfter(4, 8),
  // refused: a tag no Book has, and the read-only server
  items("remove", "tags", ["No such tag"], "", null),
  { ...items("remove", "tags", ["Christmas"], "", null), server: "read-only" },
];

/**
 * What Calibre stores of a set-fields value (#290). They come last, so that no recording before them
 * reads a Book with a respelled series or another language.
 */
export const STORAGE_RULE_TARGETS: readonly WriteTarget[] = [
  // Book 3 carries the series too and is not written: does a change of case on Book 10 reach it?
  {
    method: "POST",
    target: `/cdb/set-fields/10/${LIBRARY}`,
    body: { json: { changes: { series: CASE_ONLY_SERIES }, loaded_book_ids: [10] } },
  },
  booksAfter(3),
  // Book 5 is Russian: one 639-3 code, a 639-2/B code and a placeholder
  {
    method: "POST",
    target: `/cdb/set-fields/5/${LIBRARY}`,
    body: { json: { changes: { languages: MIXED_LANGUAGES }, loaded_book_ids: [5] } },
  },
];

/**
 * Calibre's `items` command on authors (#360, for #276), each change followed by the Books it did and
 * did not reach. They come after every other target, whose reads expect the Test library's own authors.
 * The Test library needs no change for them: the author_sort of Books 4 and 5 is not the one Calibre
 * computes, so it stands for a hand-set one.
 */
export const AUTHOR_TARGETS: readonly WriteTarget[] = [
  // the first author of Book 5, under a new name: a simple rename
  items("rename", "authors", ["Александр Пушкин"], "Alexander Pushkin", null),
  booksAfter(5, 8),
  // the third author of Book 4
  items("rename", "authors", ["James Madison"], "J. Madison", null),
  booksAfter(4, 14),
  // a merge on a Book that carries both: the third author of Book 14 into its first
  items("rename", "authors", ["Julie Sussman"], "Harold Abelson", null),
  booksAfter(13, 14),
  // a change of case with a search that finds Book 3 alone; Book 10 has the author too
  items("rename", "authors", ["Arthur Conan Doyle"], "arthur conan doyle", "id:3"),
  booksAfter(3, 8, 10),
  // the split: Book 10 gets the new name, Book 3 keeps the old one
  items("rename", "authors", ["arthur conan doyle"], "A. C. Doyle", "id:10"),
  booksAfter(3, 7, 10),
  // #370: a merge whose search leaves Book 13 with the merged author, so Calibre writes Book 14 through
  // set_field. The merge above left Book 14 [Sussman G., Abelson]: it and Book 13 get Julie Sussman back.
  setAuthors(13, ["Mine Çetinkaya-Rundel", "Johanna Hardin", "Julie Sussman"]),
  // the target before the merged author on the found Book
  setAuthors(14, ["Harold Abelson", "Gerald Jay Sussman", "Julie Sussman"]),
  items("rename", "authors", ["Julie Sussman"], "Harold Abelson", "id:14"),
  booksAfter(13, 14, 15),
  // the merged author before the target; another search than id:14, so the request has its own recording
  setAuthors(14, ["Julie Sussman", "Gerald Jay Sussman", "Harold Abelson"]),
  // Books 17 and 18 (#488) carry Julie Sussman and Gerald Jay Sussman like Book 14, and the first merge above
  // took her from them: they get her back, so the search finds three Books that all change
  setAuthors(17, ["Julie Sussman", "Gerald Jay Sussman", "Harold Abelson"]),
  setAuthors(18, ["Julie Sussman", "Gerald Jay Sussman", "Harold Abelson"]),
  items("rename", "authors", ["Julie Sussman"], "Harold Abelson", 'authors:"=Gerald Jay Sussman"'),
  booksAfter(11, 13, 14),
];

/** A set-fields write of one custom column value on Book 13, which holds no `#read`. */
const setRead = (value: string | null): WriteTarget => ({
  method: "POST",
  target: `/cdb/set-fields/13/${LIBRARY}`,
  body: { json: { changes: { "#read": value }, loaded_book_ids: [13] } },
});

/**
 * What Calibre stores of a day written into a custom date column (#431): `#read` set to 2026-03-01 on
 * Book 13, read back alone, then cleared again, so a target added after them reads the Book as before.
 */
export const CUSTOM_DATE_TARGETS: readonly WriteTarget[] = [setRead("2026-03-01"), booksAfter(13), setRead(null)];

/** The writes that come first after the reads of Annotations and Notes: one story on Books 3, 4, 10, 22 and 99. */
export const EDIT_TARGETS: readonly WriteTarget[] = [
  { method: "POST", target: `/cdb/set-fields/3/${LIBRARY}`, body: { json: PROBE_TAG_BODY } },
  // #290: lastModified of Book 3 moved; Book 4's did not
  booksAfter(3, 4),
  addProbe(1),
  addProbe(2),
  { method: "POST", target: `/cdb/delete-books/22/${LIBRARY}` },
  { method: "POST", target: `/cdb/cmd/trash/0?library_id=${LIBRARY}`, body: { json: ["list"] } },
  { method: "POST", target: `/cdb/delete-books/99/${LIBRARY}` },
  // Book 4, not 3: the file name leaves the server out, so the refusal needs a request of its own
  {
    method: "POST",
    target: `/cdb/set-fields/4/${LIBRARY}`,
    body: { json: { ...PROBE_TAG_BODY, loaded_book_ids: [4] } },
    server: "read-only",
  },
  { ...addProbe(3), server: "small-body-limit" },
  // #245: a change of case on one Book (Classic to classic on Book 10), then Book 5, which carries
  // Classic too and was never written: does Calibre rename the tag on every Book? (old #332)
  {
    method: "POST",
    target: `/cdb/set-fields/10/${LIBRARY}`,
    body: { json: { changes: { tags: CASE_ONLY_TAGS }, loaded_book_ids: [10] } },
  },
  { method: "GET", target: `/ajax/books/${LIBRARY}?ids=5` },
];

// #634: the probe's own server, a fresh copy where Book 3 still has the sort Calibre computes and
// Book 4 the hand-set one
const sortWrite = (id: number, changes: Record<string, string | string[]>): WriteTarget => ({
  method: "POST",
  target: `/cdb/set-fields/${id}/${LIBRARY}`,
  body: { json: { changes, loaded_book_ids: [id] } },
  server: "author-sort",
});
// Calibre ignores `after`: it gives each read of one Book a recording of its own
const sortRead = (id: number, after: string): WriteTarget => ({
  method: "GET",
  target: `/ajax/book/${id}/${LIBRARY}?after=${after}`,
  server: "author-sort",
});

/** An author sort longer than any column of Calibre's own window (#634). */
export const LONG_AUTHOR_SORT = "L".repeat(1000);

const FEDERALIST = ["Alexander Hamilton", "John Jay", "James Madison"];

/**
 * What Calibre does with `author_sort` in set-fields (#634, for #524), each write followed by the
 * Book it left, with its Format paths. The keys of a write are sent in the order written here, which
 * decides what Calibre stores; a recording's name does not tell that order apart.
 */
export const AUTHOR_SORT_TARGETS: readonly WriteTarget[] = [
  sortRead(3, "start"),
  sortRead(4, "start"),
  // the sort alone, over a computed one and over a hand-set one
  sortWrite(3, { author_sort: "Probe, Sort" }),
  sortRead(3, "alone"),
  sortWrite(4, { author_sort: "Probe, Sort" }),
  sortRead(4, "alone"),
  // both in one call, in both key orders
  sortWrite(4, { authors: ["Alexander Hamilton", "John Jay"], author_sort: "Sent after authors" }),
  sortRead(4, "authors-then-sort"),
  sortWrite(4, { author_sort: "Sent before authors", authors: FEDERALIST }),
  sortRead(4, "sort-then-authors"),
  // the authors alone on a hand-set sort: unchanged ones, then another order
  sortWrite(4, { author_sort: "Hamilton, Alexander" }),
  sortRead(4, "hand-set"),
  sortWrite(4, { authors: FEDERALIST }),
  sortRead(4, "same-authors"),
  sortWrite(4, { authors: ["John Jay", "Alexander Hamilton", "James Madison"] }),
  sortRead(4, "new-authors"),
  // the empty string, then a write of another Field
  sortWrite(4, { author_sort: "" }),
  sortRead(4, "empty"),
  sortWrite(4, { tags: ["sort-probe"] }),
  sortRead(4, "tags-after-empty"),
  // the value rules
  sortWrite(4, { author_sort: "Jay, John & Hamilton, Alexander &Co" }),
  sortRead(4, "ampersand"),
  sortWrite(4, { author_sort: "Line one\nLine two" }),
  sortRead(4, "newline"),
  sortWrite(4, { author_sort: "  Spaced,   Out  " }),
  sortRead(4, "spaces"),
  sortWrite(4, { author_sort: "   " }),
  sortRead(4, "blank"),
  sortWrite(4, { author_sort: LONG_AUTHOR_SORT }),
  sortRead(4, "long"),
];

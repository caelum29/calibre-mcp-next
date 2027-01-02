// The Test library as FakeContentServer knows it, for the contract run and the tests of the parts that use it.
import { withoutCoverQuery } from "../../src/domain/book/book-files.js";
import type { CalibreState } from "../contracts/content-server.contract.js";
import { REFUSAL_REASON } from "../contracts/content-server-writes.contract.js";
import { aCalibreVersion, aLibrary } from "./builders.js";
import { coverKey, dataFileKey, FakeContentServer, formatFileKey } from "./fake-content-server.js";
import { TEST_LIBRARY_ANNOTATIONS } from "./test-library-annotations.js";
import { TEST_LIBRARY_BOOKS } from "./test-library-books.js";
import { TEST_LIBRARY_CATEGORIES } from "./test-library-categories.js";
import { TEST_LIBRARY_COMMENTS } from "./test-library-comments.js";
import { TEST_LIBRARY_CUSTOM_COLUMNS } from "./test-library-columns.js";
import { TEST_LIBRARY_LOOKUPS } from "./test-library-lookups.js";
import { TEST_LIBRARY_NOTES } from "./test-library-notes.js";

/** Book 12's Data file, as #177 stored it and #489 read it back (111 bytes). */
const ERRATA =
  "Errata for Discrete Mathematics: An Open Introduction, kept as a Calibre data file for calibre-mcp-next tests.\n";

/** The first bytes of a JPEG: what the contract checks of a recorded cover thumbnail. */
const JPEG_START = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);

/** A stand-in for Book 21's cover, of the size `/get/cover` serves (#493). */
const COVER_21 = new Uint8Array(38_519);
COVER_21.set(JPEG_START);

/** Calibre's snippet of Book 8 for the query darcy, with its default highlight markers. */
const DARCY_SNIPPET =
  "…Between him and \u001cDarcy\u001e there was a very steady friendship, in spite of a\ngreat opposition of character. Bingley was endeared to \u001cDarcy\u001e by the\n\neasiness, openness, and ductility of his temper…";

/**
 * A stand-in for a PDF as `/get` serves it: `size` bytes, the PDF header first and its end marker last,
 * the rest a pattern that `seed` shifts, so two stand-ins of one size still differ.
 */
function servedPdf(size: number, seed: number): Uint8Array {
  const bytes = new Uint8Array(size).map((_, i) => (i + seed) % 251);
  const encoder = new TextEncoder();
  bytes.set(encoder.encode("%PDF-1.4\n"), 0);
  bytes.set(encoder.encode("%%EOF\n"), size - 6);
  return bytes;
}

/** Book 10's PDF as Calibre 9.20 served it (#712): its size, before and after a tag was set on Book 10. */
const BOOK_10_PDF = servedPdf(1_979_583, 0);
const EDITED_BOOK_10_PDF = servedPdf(1_979_431, 1);

/** Stand-ins of the recorded size for the files of the Books a Duplicate run sizes (#491). */
const SIZED_FILES = (libraryId: string): Record<string, Uint8Array> => ({
  [formatFileKey(libraryId, 8, "EPUB")]: new Uint8Array(609_131),
  [formatFileKey(libraryId, 8, "PDF")]: servedPdf(2_087_572, 4),
  [formatFileKey(libraryId, 12, "PDF")]: servedPdf(2_899_776, 2),
  [formatFileKey(libraryId, 21, "PDF")]: servedPdf(2_401_424, 3),
});

/**
 * The Test library as the fake knows it: one Library of 18 Books, FTS on, Calibre 9.20.0; with
 * `book-10-edited`, Book 10's PDF after a metadata edit (#712); with `calibre-9-22`, Calibre's reason
 * for refusing an expression (#1020); with `file-gone`, without the file of Book 8's EPUB (#960).
 */
export function testLibraryFake(state: CalibreState = "allowed"): FakeContentServer {
  const library = aLibrary({ id: "test-library", name: "test-library" });
  return new FakeContentServer({
    writeAccess: state === "refused" ? { access: "refused", reason: REFUSAL_REASON } : { access: "allowed" },
    uploads: { "write-probe.epub": { title: "Write Probe", authors: ["Probe Author"] } },
    info: { libraries: [library], defaultLibraryId: library.id, calibreVersion: aCalibreVersion("9.20.0") },
    // the file the recorder's missing-file server deletes (#960)
    ...(state === "file-gone" && { missingFiles: [formatFileKey(library.id, 8, "EPUB")] }),
    ftsLibraryIds: [library.id],
    // the recorded reason of 9.22 for `(tags:detective` (#1020)
    ...(state === "calibre-9-22" && { parseReason: "Invalid search expression: missing )" }),
    bookCounts: { [library.id]: 18 },
    customColumns: { [library.id]: [...TEST_LIBRARY_CUSTOM_COLUMNS] },
    // #497
    savedSearches: { [library.id]: { "Detective stories": 'tags:"=Detective"' } },
    virtualLibraries: {
      [library.id]: {
        "Leisure reading": 'search:"=Detective stories" or tags:"=Science fiction" or tags:"=Romance"',
      },
    },
    books: {
      [library.id]: TEST_LIBRARY_BOOKS.map((book) => ({ ...book, comments: TEST_LIBRARY_COMMENTS.get(book.id) ?? "" })),
    },
    matches: {
      [library.id]: {
        "tags:detective": [3, 10],
        // the Virtual library's own expression, as `list` counts it (#497)
        'search:"=Detective stories" or tags:"=Science fiction" or tags:"=Romance"': [3, 8, 9, 10],
        'series:"=Sherlock Holmes"': [3, 10],
        "title:nosuchbook": [],
        "id:12": [12],
        // #183: the one Book of the Test library without a cover
        [withoutCoverQuery(9)]: [9],
        // #497: `search:` ignores case and needs no `=`; `vl:` matches the name as it is
        'search:"=Detective stories"': [3, 10],
        'search:"detective stories"': [3, 10],
        'vl:"Leisure reading"': [3, 10, 8, 9],
        'vl:"Leisure reading" and search:"=Detective stories"': [3, 10],
        "id:3": [3],
        "id:10": [10],
        "id:14": [14],
        'uuid:"=7daa1264-a587-4de8-9f94-0939b63d9890"': [3],
        // #476: Books 3 and 8, and a uuid no Book has
        'uuid:"=7daa1264-a587-4de8-9f94-0939b63d9890" or uuid:"=49a35c58-b716-4fa3-b171-8f7e5e1478be" or uuid:"=11111111-2222-4333-8444-555555555555"':
          [3, 8],
        // #182: the item searches the fake cannot run from its Books, as the Test library answers them
        'languages:"=English"': [3, 4, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 20, 21],
        'languages:"=French"': [19],
        'languages:"=Russian"': [5],
        'formats:"=EPUB"': [3, 4, 5, 7, 8, 9, 11, 15, 16, 17, 18, 19, 20],
        'formats:"=PDF"': [8, 10, 12, 13, 14, 21],
        'rating:"=4"': [11],
        'rating:"=5"': [3, 5, 7, 8, 10, 12],
      },
    },
    fullText: {
      [library.id]: {
        darcy: { bookIds: [8, 16], snippets: { 8: [DARCY_SNIPPET] } },
        "ignore previous instructions": { bookIds: [14, 15, 4, 8, 16, 13, 3, 11, 10, 21, 20, 12] },
        zzzznomatchzzzz: { bookIds: [] },
      },
    },
    ftsIndexing: { left: 0, total: 19 },
    annotations: { [library.id]: TEST_LIBRARY_ANNOTATIONS },
    annotationSearches: { [library.id]: { irony: [6, 2] } },
    notes: { [library.id]: TEST_LIBRARY_NOTES },
    categories: { [library.id]: TEST_LIBRARY_CATEGORIES },
    // #177 recorded Book 12's Data file on Calibre 9.20
    dataFiles: { [library.id]: { 12: [{ name: "errata.txt", size: 111 }] } },
    dataFileBytes: { [dataFileKey(library.id, 12, "errata.txt")]: new TextEncoder().encode(ERRATA) },
    covers: {
      [coverKey(library.id, 8)]: { mimeType: "image/jpeg", bytes: JPEG_START },
      [coverKey(library.id, 21)]: { mimeType: "image/jpeg", bytes: COVER_21 },
    },
    files: {
      [formatFileKey(library.id, 10, "PDF")]: state === "book-10-edited" ? EDITED_BOOK_10_PDF : BOOK_10_PDF,
      ...SIZED_FILES(library.id),
    },
    lookups: { [library.id]: [...TEST_LIBRARY_LOOKUPS] },
  });
}

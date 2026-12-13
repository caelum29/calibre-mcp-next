// Catalog scenarios of calibre_add_books; the order is the one the catalog property takes (its first is used).
import { METADATA_READER, TEXT_EXTRACTOR } from "../../../src/app/ports/converters.js";
import { LOCAL_FILES } from "../../../src/app/ports/local-files.js";
import { aBook } from "../../fakes/builders.js";
import { FakeContentServer } from "../../fakes/fake-content-server.js";
import { FakeLocalFiles } from "../../fakes/fake-local-files.js";
import { FakeMetadataReader } from "../../fakes/fake-metadata-reader.js";
import { FakeTextExtractor } from "../../fakes/fake-text-extractor.js";
import { myBooks, work, MY, WRITES_ON } from "../shelves.js";
import type { Scenario } from "./scenario.js";

/** My_Books holds Book 42; a search by its title words finds it (calibre_add_books, #33). */
const addShelf = () =>
  new FakeContentServer({
    info: { libraries: [myBooks, work], defaultLibraryId: myBooks.id },
    books: { [myBooks.id]: [aBook({ id: 42, title: "Fluent Python", authors: ["Luciano Ramalho"] })] },
    matches: { [myBooks.id]: { 'title:"Fluent Python"': [42] } },
  });

/** Files under the add root /books, read by fake converters: one duplicate of Book 42, one new. */
const addFiles = () => [
  {
    token: LOCAL_FILES,
    value: new FakeLocalFiles({
      roots: ["/books"],
      files: { "/books/fluent-python.epub": "Fluent Python", "/books/learning-go.pdf": "ISBN 978-0-306-40615-7" },
    }),
  },
  { token: TEXT_EXTRACTOR, value: new FakeTextExtractor() },
  { token: METADATA_READER, value: new FakeMetadataReader() },
];

/** A folder under the add root: the duplicate of Book 42, a scan with no text, and two entries it skips (#571). */
const folderFiles = () => [
  {
    token: LOCAL_FILES,
    value: new FakeLocalFiles({
      roots: ["/books"],
      files: {
        "/books/Inbox/fluent-python.epub": "Fluent Python",
        // the same bytes as the file above: a same_file (#573)
        "/books/Inbox/fluent-python copy.epub": "Fluent Python",
        "/books/Inbox/Scans/scan-0001.pdf": " ",
        "/books/Inbox/.DS_Store": "finder",
        "/books/Inbox/notes.txt": "a note",
      },
    }),
  },
  { token: TEXT_EXTRACTOR, value: new FakeTextExtractor() },
  { token: METADATA_READER, value: new FakeMetadataReader() },
];

/** 21 PDFs under the add root: more than one folder call adds without asking, so the first call is a Preview (#574). */
const largeFolderFiles = () => [
  {
    token: LOCAL_FILES,
    value: new FakeLocalFiles({
      roots: ["/books"],
      files: Object.fromEntries(
        Array.from({ length: 21 }, (_, i) => [
          `/books/Large/paper-${String(i + 1).padStart(2, "0")}.pdf`,
          `paper ${i + 1}`,
        ]),
      ),
    }),
  },
  { token: TEXT_EXTRACTOR, value: new FakeTextExtractor() },
  { token: METADATA_READER, value: new FakeMetadataReader() },
];

export const addBooksScenarios: Scenario[] = [
  {
    title: "a duplicate, a new file fixed after upload, and a path outside the add roots",
    tool: "calibre_add_books",
    settings: WRITES_ON,
    args: {
      paths: ["/books/fluent-python.epub", "/books/learning-go.pdf", "/etc/passwd"],
      library_id: "My_Books",
    },
    server: addShelf,
    ports: addFiles,
    logged: { ...MY, bookIds: [43] },
  },
  {
    title: "a duplicate added anyway",
    tool: "calibre_add_books",
    settings: WRITES_ON,
    args: { paths: ["/books/fluent-python.epub"], library_id: "My_Books", allow_duplicate: true },
    server: addShelf,
    ports: addFiles,
    logged: { ...MY, bookIds: [43] },
  },
  {
    title: "no Library named while two are served",
    tool: "calibre_add_books",
    settings: WRITES_ON,
    args: { paths: ["/books/learning-go.pdf"] },
    server: addShelf,
    ports: addFiles,
    logged: {},
  },
  {
    title: "a folder: a duplicate, a same_file, a scan with no text, and skipped entries",
    tool: "calibre_add_books",
    settings: WRITES_ON,
    args: { folder: "/books/Inbox", library_id: "My_Books" },
    server: addShelf,
    ports: folderFiles,
    logged: { ...MY, bookIds: [43] },
  },
  {
    title: "a folder of 21 files: its Preview, nothing uploaded",
    tool: "calibre_add_books",
    settings: WRITES_ON,
    args: { folder: "/books/Large", library_id: "My_Books" },
    server: addShelf,
    ports: largeFolderFiles,
    logged: MY,
  },
];

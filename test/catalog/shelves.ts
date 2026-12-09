// Shelves and constants that the catalog scenarios of two or more tools share. One used by a
// single tool lives in that tool's file under scenarios/.
import { BOOK_TEXT_SOURCE } from "../../src/app/ports/book-text.js";
import type { Settings } from "../../src/app/ports/runtime.js";
import { canonicalItemChange, type ItemChangeCall } from "../../src/domain/write/category-item-change.js";
import { callDigest, issueBinding } from "../../src/domain/write/confirmation.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeBookTextSource } from "../fakes/fake-book-text-source.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { CLOCK_NOW, fakeSettings } from "../helpers.js";
import { FakeSigner } from "../fakes/fake-signer.js";

export const myBooks = aLibrary({ id: "My_Books", name: "My Books" });

export const work = aLibrary({ id: "Work", name: "Work" });

export const twoLibraries = (defaultLibraryId = myBooks.id) =>
  new FakeContentServer({
    info: { libraries: [myBooks, work], defaultLibraryId },
    ftsLibraryIds: [myBooks.id],
    bookCounts: { [myBooks.id]: 3000, [work.id]: 40 },
  });

export const unreachable = () => {
  const server = twoLibraries();
  server.failWith({ code: "unreachable", retryable: true, url: fakeSettings.serverUrl });
  return server;
};

/** My_Books holds 30 Books (ids 101 to 130), 25 of them tagged python. */
export const pythonShelf = () => {
  const books = Array.from({ length: 30 }, (_, i) =>
    aBook({ id: 101 + i, title: `Book number ${i + 1}`, authors: ["A. Author"] }),
  );
  return new FakeContentServer({
    info: { libraries: [myBooks, work], defaultLibraryId: myBooks.id },
    books: { [myBooks.id]: books },
    matches: { [myBooks.id]: { 'tags:"python"': books.slice(0, 25).map((b) => b.id) } },
  });
};

/** My_Books holds one Book with every Field set, two Formats and two custom columns. */
export const detailedBook = aBook({
  id: 42,
  uuid: "0d6f0a3e-8a0e-4c1b-9a37-1f2e3d4c5b6a",
  title: "Fluent Python",
  authors: ["Luciano Ramalho"],
  formats: ["EPUB", "PDF"],
  series: { name: "Python in depth", index: 2.5 },
  tags: ["python", "programming"],
  rating: 4.5,
  comments: "<p>About Python</p>",
  identifiers: { isbn: "9781492056355", google: "abc" },
  languages: ["eng", "ukr"],
  publisher: "O'Reilly",
  published: "2022-04-01T00:00:00+00:00",
  customFields: [
    { key: "#shelf", name: "Shelf", datatype: "text", value: "Desk" },
    { key: "#pages", name: "Pages", datatype: "int", value: 1012 },
    { key: "#genres", name: "Genres", datatype: "text", value: ["Programming", "Reference"] },
  ],
});

export const oneBookShelf = () =>
  new FakeContentServer({
    info: { libraries: [myBooks, work], defaultLibraryId: myBooks.id },
    books: { [myBooks.id]: [detailedBook] },
    matches: { [myBooks.id]: { [`uuid:"=${detailedBook.uuid}"`]: [42] } },
  });

/** The Confirmation of a Preview of `change` on Book 42 of My_Books alone (#240). */
export const itemConfirmation = (change: ItemChangeCall) =>
  issueBinding(
    new FakeSigner(),
    {
      purpose: change.action === "rename" ? "rename_category_item" : "remove_category_item",
      shape: "carriers",
      libraryId: myBooks.id,
      call: callDigest(new FakeSigner(), { change: canonicalItemChange(change) }),
      bookIds: [42],
    },
    CLOCK_NOW,
  ).token;

/** Book 42 of My_Books has a 30,000-character PDF text. */
export const bookTexts = () => {
  const texts = new FakeBookTextSource({
    "My_Books/42": { pdf: "Fluent Python. ".repeat(2000) },
  });
  return [{ token: BOOK_TEXT_SOURCE, value: texts }];
};

/** Every Book text fails: the PDF is encrypted. The use-case stamps the Library it resolved (#138). */
export const lockedText = () => {
  const texts = new FakeBookTextSource({});
  texts.failWith({ code: "file_encrypted", retryable: false, format: "pdf" });
  return [{ token: BOOK_TEXT_SOURCE, value: texts }];
};

/** What a call's `tool call` line names when only the Library is known. */
export const MY = { libraryId: myBooks.id };

/** The Library and Book 42, what a call on Book 42 of My_Books logs. */
export const BOOK_42 = { ...MY, bookIds: [42] };

/** A call that fails before it names a Library or a Book logs nothing. */
export const NOTHING = {};

/** A write tool is listed only with the Write gate on (ADR-0009). */
export const WRITES_ON: Settings = { ...fakeSettings, writeEnabled: true };

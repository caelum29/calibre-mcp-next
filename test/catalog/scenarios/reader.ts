// Catalog scenarios of calibre_reader; the order is the one the catalog property takes (its first is used).
import { issueReaderHandle } from "../../../src/domain/widget/reader-handle.js";
import { FakeSigner } from "../../fakes/fake-signer.js";
import { oneBookShelf, bookTexts, myBooks, BOOK_42, NOTHING } from "../shelves.js";
import type { Scenario } from "./scenario.js";

const pdf = { libraryId: myBooks.id, bookId: 42, format: "PDF", page: 1 };

// The version the shelf's PDF of Book 42 is served with, as calibre_show_book would sign it.
const served = await oneBookShelf().formatRange(pdf, { start: 0, length: 1 });
if (!served.ok) throw new Error("the shelf serves Book 42's PDF");

export const readerScenarios: Scenario[] = [
  {
    title: "Book 42's header",
    tool: "calibre_reader",
    args: { handle: issueReaderHandle(new FakeSigner(), { ...pdf, version: served.value.version }) },
    server: oneBookShelf,
    ports: bookTexts,
    logged: BOOK_42,
  },
  {
    title: "handle of a file that changed since",
    tool: "calibre_reader",
    args: { handle: issueReaderHandle(new FakeSigner(), { ...pdf, version: '"older"' }) },
    server: oneBookShelf,
    logged: BOOK_42,
  },
  {
    title: "handle this server did not issue",
    tool: "calibre_reader",
    args: { handle: "not.a-handle" },
    server: oneBookShelf,
    logged: NOTHING,
  },
];

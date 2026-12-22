// Catalog scenarios of calibre_reader_bytes; the order is the one the catalog property takes (its first is used).
import { issueReaderHandle } from "../../../src/domain/widget/reader-handle.js";
import { FakeSigner } from "../../fakes/fake-signer.js";
import { oneBookShelf, myBooks, BOOK_42, NOTHING } from "../shelves.js";
import type { Scenario } from "./scenario.js";

const pdf = { libraryId: myBooks.id, bookId: 42, format: "PDF", page: 1 };

// The version the shelf's PDF of Book 42 is served with, as calibre_show_book would sign it.
const served = await oneBookShelf().formatRange(pdf, { start: 0, length: 1 });
if (!served.ok) throw new Error("the shelf serves Book 42's PDF");

export const readerBytesScenarios: Scenario[] = [
  {
    title: "first chunk of Book 42's PDF",
    tool: "calibre_reader_bytes",
    args: {
      handle: issueReaderHandle(new FakeSigner(), { ...pdf, version: served.value.version }),
      start: 0,
      length: 8,
    },
    server: oneBookShelf,
    logged: BOOK_42,
  },
  {
    title: "handle of a file that changed since",
    tool: "calibre_reader_bytes",
    args: { handle: issueReaderHandle(new FakeSigner(), { ...pdf, version: '"older"' }), start: 0, length: 8 },
    server: oneBookShelf,
    logged: BOOK_42,
  },
  {
    title: "handle this server did not issue",
    tool: "calibre_reader_bytes",
    args: { handle: "not.a-handle", start: 0, length: 8 },
    server: oneBookShelf,
    logged: NOTHING,
  },
];

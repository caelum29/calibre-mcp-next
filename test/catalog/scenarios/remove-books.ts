// Catalog scenarios of calibre_remove_books; the order is the one the catalog property takes (its first is used).
import { callDigest, issueBinding } from "../../../src/domain/write/confirmation.js";
import { CLOCK_NOW } from "../../helpers.js";
import { FakeSigner } from "../../fakes/fake-signer.js";
import { myBooks, detailedBook, oneBookShelf, MY, BOOK_42, WRITES_ON } from "../shelves.js";
import type { Scenario } from "./scenario.js";

/** The Confirmation of a Preview of removing Book 42 from My_Books, as the connection's fake Signer signs it. */
const removalConfirmation = issueBinding(
  new FakeSigner(),
  {
    purpose: "remove_books",
    shape: "books",
    libraryId: myBooks.id,
    call: callDigest(new FakeSigner(), { ids: [42] }),
    books: [{ id: 42, lastModified: detailedBook.lastModified }],
  },
  CLOCK_NOW,
).token;

export const removeBooksScenarios: Scenario[] = [
  {
    title: "an in-band Preview, one id not found",
    tool: "calibre_remove_books",
    settings: WRITES_ON,
    args: { book_ids: [42, 9999], library_id: "My_Books" },
    server: oneBookShelf,
    logged: BOOK_42,
  },
  {
    title: "confirmed in-band",
    tool: "calibre_remove_books",
    settings: WRITES_ON,
    args: { book_ids: [42], confirmation: removalConfirmation },
    server: oneBookShelf,
    logged: BOOK_42,
  },
  {
    title: "a confirmation this server did not issue",
    tool: "calibre_remove_books",
    settings: WRITES_ON,
    args: { book_ids: [42], library_id: "My_Books", confirmation: "eyJ2IjoxfQ.forged" },
    server: oneBookShelf,
    logged: { bookIds: [42] },
  },
  {
    title: "no id is a Book",
    tool: "calibre_remove_books",
    settings: WRITES_ON,
    args: { book_ids: [9999], library_id: "My_Books" },
    server: oneBookShelf,
    logged: { ...MY, bookIds: [9999] },
  },
];

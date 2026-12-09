// Catalog scenarios of calibre_update_books; the order is the one the catalog property takes (its first is used).
import { canonicalChange } from "../../../src/domain/write/bulk-update.js";
import { callDigest, issueBinding } from "../../../src/domain/write/confirmation.js";
import { CLOCK_NOW } from "../../helpers.js";
import { FakeSigner } from "../../fakes/fake-signer.js";
import { myBooks, detailedBook, oneBookShelf, MY, BOOK_42, WRITES_ON } from "../shelves.js";
import type { Scenario } from "./scenario.js";

/** The change both update_books Confirmations below confirm. */
const toCheck = canonicalChange({ renameTags: [], addTags: ["to-check"], removeTags: [] });

/** The Confirmation of a Preview of adding to-check to Book 42 of My_Books (calibre_update_books, #243). */
const tagConfirmation = issueBinding(
  new FakeSigner(),
  {
    purpose: "update_books",
    shape: "books",
    libraryId: myBooks.id,
    call: callDigest(new FakeSigner(), { ids: [42], change: toCheck }),
    books: [{ id: 42, lastModified: detailedBook.lastModified }],
  },
  CLOCK_NOW,
).token;

/** The search that finds Book 42 of My_Books. */
const BOOK_42_QUERY = `uuid:"=${detailedBook.uuid}"`;

/** The Confirmation of a Preview of adding to-check to the Books BOOK_42_QUERY finds (calibre_update_books, #244). */
const searchTagConfirmation = issueBinding(
  new FakeSigner(),
  {
    purpose: "update_books",
    shape: "search",
    libraryId: myBooks.id,
    call: callDigest(new FakeSigner(), { query: BOOK_42_QUERY, change: toCheck }),
    books: [{ id: 42, lastModified: detailedBook.lastModified }],
  },
  CLOCK_NOW,
).token;

export const updateBooksScenarios: Scenario[] = [
  {
    title: "an in-band Preview of an added tag, one id not found",
    tool: "calibre_update_books",
    settings: WRITES_ON,
    args: { book_ids: [42, 9999], library_id: "My_Books", add_tags: ["to-check"], remove_tags: ["Python"] },
    server: oneBookShelf,
    logged: BOOK_42,
  },
  {
    title: "confirmed in-band",
    tool: "calibre_update_books",
    settings: WRITES_ON,
    args: { book_ids: [42], add_tags: ["to-check"], confirmation: tagConfirmation },
    server: oneBookShelf,
    logged: BOOK_42,
  },
  {
    title: "an in-band Preview of Fields set on many Books (#246)",
    tool: "calibre_update_books",
    settings: WRITES_ON,
    args: { book_ids: [42], library_id: "My_Books", publisher: "O'Reilly", rating: 4, pubdate: "2020" },
    server: oneBookShelf,
    logged: BOOK_42,
  },
  {
    title: "a Field one Book holds alone, refused (#246)",
    tool: "calibre_update_books",
    settings: WRITES_ON,
    args: { book_ids: [42], library_id: "My_Books", title: "X" },
    server: oneBookShelf,
    logged: { bookIds: [42] },
  },
  {
    title: "nothing to change",
    tool: "calibre_update_books",
    settings: WRITES_ON,
    args: { book_ids: [42], library_id: "My_Books", add_tags: ["PYTHON"] },
    server: oneBookShelf,
    logged: BOOK_42,
  },
  {
    title: "a change of case in rename_tags, refused (#240)",
    tool: "calibre_update_books",
    settings: WRITES_ON,
    args: { book_ids: [42], library_id: "My_Books", rename_tags: [{ from: "python", to: "Python" }] },
    server: oneBookShelf,
    logged: { bookIds: [42] },
  },
  {
    title: "an in-band Preview of the Books a query finds",
    tool: "calibre_update_books",
    settings: WRITES_ON,
    args: { query: BOOK_42_QUERY, library_id: "My_Books", add_tags: ["to-check"] },
    server: oneBookShelf,
    logged: BOOK_42,
  },
  {
    title: "a query confirmed in-band",
    tool: "calibre_update_books",
    settings: WRITES_ON,
    args: { query: BOOK_42_QUERY, add_tags: ["to-check"], confirmation: searchTagConfirmation },
    server: oneBookShelf,
    logged: BOOK_42,
  },
  {
    title: "a query that finds no Book",
    tool: "calibre_update_books",
    settings: WRITES_ON,
    args: { query: "tags:nothing", library_id: "My_Books", add_tags: ["to-check"] },
    server: oneBookShelf,
    logged: MY,
  },
  {
    title: "book_ids and query together",
    tool: "calibre_update_books",
    settings: WRITES_ON,
    args: { book_ids: [42], query: "tags:python", add_tags: ["to-check"] },
    server: oneBookShelf,
    logged: { bookIds: [42] },
  },
];

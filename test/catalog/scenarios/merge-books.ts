// Catalog scenarios of calibre_merge_books; the order is the one the catalog property takes (its first is used).
import { withoutCoverQuery } from "../../../src/domain/book/book-files.js";
import { callDigest, issueBinding } from "../../../src/domain/write/confirmation.js";
import { aBook, anAnnotation } from "../../fakes/builders.js";
import { FakeContentServer } from "../../fakes/fake-content-server.js";
import { FakeSigner } from "../../fakes/fake-signer.js";
import { CLOCK_NOW } from "../../helpers.js";
import { MY, myBooks, unreachable, work, WRITES_ON } from "../shelves.js";
import type { Scenario } from "./scenario.js";

const copies = { title: "Emma", authors: ["Jane Austen"] };
const target = aBook({
  id: 51,
  ...copies,
  formats: ["PDF"],
  tags: ["Novel"],
  customFields: [{ key: "#shelf", name: "Shelf", datatype: "text", value: null }],
});
const source = aBook({
  id: 52,
  ...copies,
  formats: ["PDF", "EPUB"],
  tags: ["Classic"],
  publisher: "Penguin",
  published: "2003-01-14T22:00:00+00:00",
  series: { name: "Austen", index: 4 },
  rating: 4.5,
  identifiers: { isbn: "9780141439587" },
  comments: "<p>A matchmaker is matched.</p>",
  customFields: [{ key: "#shelf", name: "Shelf", datatype: "text", value: "Regency" }],
});
const persuasion = aBook({ id: 53, title: "Persuasion", authors: ["Jane Austen"], formats: [] });

/** My_Books holds two copies of Emma, 51 without a cover and 52 with more of everything, a Data file of the same name among it, and Persuasion, 53. */
const mergeShelf = () =>
  new FakeContentServer({
    info: { libraries: [myBooks, work], defaultLibraryId: myBooks.id },
    books: { [myBooks.id]: [target, source, persuasion] },
    matches: { [myBooks.id]: { [withoutCoverQuery(51)]: [51] } },
    annotations: { [myBooks.id]: [anAnnotation({ bookId: 52 })] },
    dataFiles: { [myBooks.id]: { 51: [{ name: "errata.txt", size: 40 }], 52: [{ name: "errata.txt", size: 111 }] } },
  });

/** {@link mergeShelf} whose Fields write is refused, after the Format is added. */
const refusedFields = () => {
  const server = mergeShelf();
  const url = "http://localhost:8080";
  server.failNext("setFields", { code: "write_access_denied", retryable: false, url, reason: "read-only" });
  return server;
};

/** {@link mergeShelf} whose Fields write gets no answer and is not applied. */
const unansweredFields = () => {
  const server = mergeShelf();
  server.failNext("setFields", { code: "write_unconfirmed", retryable: false, url: "http://localhost:8080" });
  return server;
};

/** The Confirmation of a Preview of merging Book 52 into Book 51, as the connection's fake Signer signs it. */
const mergeConfirmation = issueBinding(
  new FakeSigner(),
  {
    purpose: "merge_books",
    shape: "books",
    libraryId: myBooks.id,
    call: callDigest(new FakeSigner(), { change: JSON.stringify({ targetId: 51, sourceIds: [52] }) }),
    books: [target, source],
  },
  CLOCK_NOW,
).token;

const BOTH = { ...MY, bookIds: [51, 52] };

export const mergeBooksScenarios: Scenario[] = [
  {
    title: "an in-band Preview",
    tool: "calibre_merge_books",
    settings: WRITES_ON,
    args: { target_id: 51, source_ids: [52], library_id: "My_Books" },
    server: mergeShelf,
    logged: BOTH,
  },
  {
    title: "a Preview of Books that are not one work",
    tool: "calibre_merge_books",
    settings: WRITES_ON,
    args: { target_id: 51, source_ids: [53], library_id: "My_Books" },
    server: mergeShelf,
    logged: { ...MY, bookIds: [51, 53] },
  },
  {
    title: "confirmed in-band",
    tool: "calibre_merge_books",
    settings: WRITES_ON,
    args: { target_id: 51, source_ids: [52], confirmation: mergeConfirmation },
    server: mergeShelf,
    logged: BOTH,
  },
  {
    title: "stopped part way",
    tool: "calibre_merge_books",
    settings: WRITES_ON,
    args: { target_id: 51, source_ids: [52], confirmation: mergeConfirmation },
    server: refusedFields,
    logged: BOTH,
  },
  {
    title: "stopped at a step with no answer",
    tool: "calibre_merge_books",
    settings: WRITES_ON,
    args: { target_id: 51, source_ids: [52], confirmation: mergeConfirmation },
    server: unansweredFields,
    logged: BOTH,
  },
  {
    title: "a confirmation this server did not issue",
    tool: "calibre_merge_books",
    settings: WRITES_ON,
    args: { target_id: 51, source_ids: [52], library_id: "My_Books", confirmation: "eyJ2IjoxfQ.forged" },
    server: mergeShelf,
    logged: { bookIds: [51, 52] },
  },
  {
    title: "the Target Book as its own Source Book",
    tool: "calibre_merge_books",
    settings: WRITES_ON,
    args: { target_id: 51, source_ids: [51], library_id: "My_Books" },
    server: mergeShelf,
    logged: { bookIds: [51, 51] },
  },
  {
    title: "an id no Book has",
    tool: "calibre_merge_books",
    settings: WRITES_ON,
    args: { target_id: 51, source_ids: [9999], library_id: "My_Books" },
    server: mergeShelf,
    logged: { ...MY, bookIds: [51, 9999] },
  },
  {
    title: "Content Server unreachable",
    tool: "calibre_merge_books",
    settings: WRITES_ON,
    args: { target_id: 51, source_ids: [52] },
    server: unreachable,
    logged: { bookIds: [51, 52] },
  },
];

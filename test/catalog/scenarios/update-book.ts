// Catalog scenarios of calibre_update_book; the order is the one the catalog property takes (its first is used).
import { fakeSettings } from "../../helpers.js";
import { oneBookShelf, MY, BOOK_42, WRITES_ON } from "../shelves.js";
import type { Scenario } from "./scenario.js";

export const updateBookScenarios: Scenario[] = [
  {
    title: "tags, identifiers and a custom column",
    tool: "calibre_update_book",
    settings: WRITES_ON,
    args: {
      book_id: 42,
      library_id: "My_Books",
      tags: ["python"],
      identifiers: { isbn: "9781492056356" },
      custom_fields: { "#shelf": "Attic" },
    },
    server: oneBookShelf,
    logged: BOOK_42,
  },
  {
    title: "Comments, sanitised, naming what was removed",
    tool: "calibre_update_book",
    settings: WRITES_ON,
    args: {
      book_id: 42,
      library_id: "My_Books",
      comments: '<p class="x">Notes on <b>Python</b>.</p><img src="c.jpg">',
    },
    server: oneBookShelf,
    logged: BOOK_42,
  },
  {
    title: "a write whose answer was lost, confirmed by re-read",
    tool: "calibre_update_book",
    settings: WRITES_ON,
    args: { book_id: 42, library_id: "My_Books", rating: 5 },
    server: () => {
      const server = oneBookShelf();
      server.failNext(
        "setFields",
        { code: "write_unconfirmed", retryable: false, url: fakeSettings.serverUrl },
        { afterApplying: true },
      );
      return server;
    },
    logged: BOOK_42,
  },
  {
    title: "no Library named while two are served",
    tool: "calibre_update_book",
    settings: WRITES_ON,
    args: { book_id: 42, tags: ["python"] },
    server: oneBookShelf,
    logged: { bookIds: [42] },
  },
  {
    title: "unknown id",
    tool: "calibre_update_book",
    settings: WRITES_ON,
    args: { book_id: 9999, library_id: "My_Books", tags: ["python"] },
    server: oneBookShelf,
    logged: { ...MY, bookIds: [9999] },
  },
];

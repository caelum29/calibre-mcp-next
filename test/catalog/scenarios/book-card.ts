// Catalog scenarios of calibre_book_card; the order is the one the catalog property takes (its first is used).
import { FakeSigner } from "../../fakes/fake-signer.js";
import { issueWidgetHandle } from "../../../src/domain/widget/widget-handle.js";
import { myBooks, oneBookShelf, MY, BOOK_42, NOTHING } from "../shelves.js";
import type { Scenario } from "./scenario.js";

export const bookCardScenarios: Scenario[] = [
  {
    title: "Book 42's handle",
    tool: "calibre_book_card",
    args: { handle: issueWidgetHandle(new FakeSigner(), { libraryId: myBooks.id, bookIds: [42] }) },
    server: oneBookShelf,
    logged: BOOK_42,
  },
  {
    title: "handle of a deleted Book",
    tool: "calibre_book_card",
    args: { handle: issueWidgetHandle(new FakeSigner(), { libraryId: myBooks.id, bookIds: [404] }) },
    server: oneBookShelf,
    logged: MY,
  },
  {
    title: "handle of a Library that is gone",
    tool: "calibre_book_card",
    args: { handle: issueWidgetHandle(new FakeSigner(), { libraryId: "Gone", bookIds: [42] }) },
    server: oneBookShelf,
    logged: NOTHING,
  },
];

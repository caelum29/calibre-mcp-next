// Catalog scenarios of calibre_open_book; the order is the one the catalog property takes (its first is used).
import { FakeBookViewer } from "../../fakes/fake-book-viewer.js";
import { BOOK_VIEWER } from "../../../src/app/ports/runtime.js";
import { oneBookShelf, BOOK_42 } from "../shelves.js";
import type { Scenario } from "./scenario.js";

export const openBookScenarios: Scenario[] = [
  {
    title: "Book 42 in its PDF",
    tool: "calibre_open_book",
    args: { book_id: 42, format: "PDF" },
    server: oneBookShelf,
    logged: BOOK_42,
  },
  {
    title: "no Calibre viewer",
    tool: "calibre_open_book",
    args: { book_id: 42 },
    server: oneBookShelf,
    ports: () => {
      const viewer = new FakeBookViewer();
      viewer.failWith("open exited with code 1");
      return [{ token: BOOK_VIEWER, value: viewer }];
    },
    logged: BOOK_42,
  },
];

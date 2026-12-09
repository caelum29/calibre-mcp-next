// Catalog scenarios of calibre_remove_category_item; the order is the one the catalog property takes (its first is used).
import { oneBookShelf, itemConfirmation, MY, BOOK_42, WRITES_ON } from "../shelves.js";
import type { Scenario } from "./scenario.js";

export const removeCategoryItemScenarios: Scenario[] = [
  {
    title: "an in-band Preview of a removed custom column value",
    tool: "calibre_remove_category_item",
    settings: WRITES_ON,
    args: { field: "#shelf", item: "desk", library_id: "My_Books" },
    server: oneBookShelf,
    logged: BOOK_42,
  },
  {
    title: "confirmed in-band",
    tool: "calibre_remove_category_item",
    settings: WRITES_ON,
    args: {
      field: "series",
      item: "Python in depth",
      confirmation: itemConfirmation({ action: "remove", field: "series", item: "Python in depth" }),
    },
    server: oneBookShelf,
    logged: BOOK_42,
  },
  {
    title: "an item no Book carries",
    tool: "calibre_remove_category_item",
    settings: WRITES_ON,
    args: { field: "tags", item: "nope", library_id: "My_Books" },
    server: oneBookShelf,
    logged: MY,
  },
];

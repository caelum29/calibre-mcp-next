// Catalog scenarios of calibre_rename_category_item; the order is the one the catalog property takes (its first is used).
import { oneBookShelf, itemConfirmation, MY, BOOK_42, WRITES_ON } from "../shelves.js";
import type { Scenario } from "./scenario.js";

export const renameCategoryItemScenarios: Scenario[] = [
  {
    title: "an in-band Preview of a renamed tag",
    tool: "calibre_rename_category_item",
    settings: WRITES_ON,
    args: { field: "tags", item: "Python", new_name: "Python 3", library_id: "My_Books" },
    server: oneBookShelf,
    logged: BOOK_42,
  },
  {
    title: "a merge confirmed in-band",
    tool: "calibre_rename_category_item",
    settings: WRITES_ON,
    args: {
      field: "tags",
      item: "python",
      new_name: "programming",
      confirmation: itemConfirmation({ action: "rename", field: "tags", item: "python", newName: "programming" }),
    },
    server: oneBookShelf,
    logged: BOOK_42,
  },
  {
    title: "the name the item has already",
    tool: "calibre_rename_category_item",
    settings: WRITES_ON,
    args: { field: "publisher", item: "o'reilly", new_name: "O'Reilly", library_id: "My_Books" },
    server: oneBookShelf,
    logged: MY,
  },
  {
    title: "a Field it does not support",
    tool: "calibre_rename_category_item",
    settings: WRITES_ON,
    args: { field: "rating", item: "5", new_name: "4", library_id: "My_Books" },
    server: oneBookShelf,
    logged: MY,
  },
];

// Catalog seam (#426): the description tools/list gives each limit parameter, whose range words the
// tool kit writes from the domain Limit, and the calibre_search_in_book cursor, which names every
// argument its Passage Cursor binds. Literal texts: a change to any of them is a tools/list change.
import { afterEach, describe, expect, it } from "vitest";
import { connectStdio, type Connected } from "../helpers.js";

const open: Connected[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
});

async function describedParams() {
  const connected = await connectStdio({ pin: "2026-07-28" });
  open.push(connected);
  const { tools } = await connected.client.listTools();
  return (tool: string, param: string): string | undefined => {
    const schema = tools.find((t) => t.name === tool)?.inputSchema.properties?.[param];
    const description =
      typeof schema === "object" && schema !== null && !Array.isArray(schema) ? schema["description"] : undefined;
    return typeof description === "string" ? description : undefined;
  };
}

describe("tools/list limit parameters (#426)", () => {
  it.each([
    ["calibre_find_books", "limit", "Books per page, up to 50; default 20. 0 gives only how many Books match."],
    [
      "calibre_list_category_items",
      "limit",
      "Items per page, up to 100; default 50. 0 gives only the number of items.",
    ],
    [
      "calibre_read_book",
      "max_chars",
      "Longest window in characters, 500 to 12000; default 8000. A window ends at a sentence where it can.",
    ],
    [
      "calibre_get_book_outline",
      "max_level",
      "Deepest section level to list, 1 (chapters or parts only) to 4; default 2.",
    ],
    [
      "calibre_search_in_book",
      "limit",
      "Most Passages to show, in text order, up to 30; default 10. The total counts them all.",
    ],
    ["calibre_list_figures", "limit", "Figures per page, up to 100; default 30. Long Captions can end a page earlier."],
    [
      "calibre_search_full_text",
      "limit",
      "How many of the best-matching Books to show with snippets, up to 50; default 5. 0 gives only the count. The total counts them all.",
    ],
    [
      "calibre_search_notes",
      "limit",
      "Notes per page of a search, up to 50; default 20. 0 gives only the count. The total counts them all.",
    ],
    [
      "calibre_search_annotations",
      "limit",
      "Annotations per page, up to 50; default 20. 0 gives only the count. The total counts them all.",
    ],
  ])("%s %s keeps its description", async (tool, param, description) => {
    expect((await describedParams())(tool, param)).toBe(description);
  });

  it("calibre_search_in_book cursor names every argument the Cursor binds, format too", async () => {
    expect((await describedParams())("calibre_search_in_book", "cursor")).toBe(
      "The next_cursor from the previous result, for the Passages after it. Same book_id, query, mode and format.",
    );
  });
});

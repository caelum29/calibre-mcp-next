// The live side of the query-accuracy eval (#469): a reference Search expression run on the Test
// library's Content Server, and the agent's last search re-run through the server under test.
// calibre_find_books is re-run without its cursor and paged to the end, so the answer is the whole
// Book set its query selects; calibre_search_full_text is re-run as the agent sent it.
import type { BookSet } from "./accuracy-score.mjs";
import { asJson, type JsonObject, type JsonValue } from "./case.mjs";
import type { AccuracyPorts, ToolRunner } from "./run.mjs";
import type { RecordedCall } from "./score.mjs";
import { TEST_LIBRARY } from "./server-tools.mjs";

// far more than the Test library holds: one search gives every matching Book
const ALL_BOOKS = 100_000;
// calibre_find_books' largest page, and a stop for a cursor that never ends
const PAGE = 50;
const MAX_PAGES = 100;

const isObject = (value: JsonValue | undefined): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The Book ids of a `books` list of objects with `book_id`, or undefined when there is none. */
function bookIdsOf(structured: JsonObject | undefined): number[] | undefined {
  const books = structured?.["books"];
  if (!Array.isArray(books)) return undefined;
  return books.flatMap((book) => (isObject(book) && typeof book["book_id"] === "number" ? [book["book_id"]] : []));
}

/** The Books a Search expression selects on the Test library, straight from the Content Server. */
async function referenceBooks(serverUrl: string, expression: string): Promise<BookSet> {
  const url = new URL(`/ajax/search/${TEST_LIBRARY}`, serverUrl);
  url.searchParams.set("query", expression);
  url.searchParams.set("num", String(ALL_BOOKS));
  const response = await fetch(url);
  if (!response.ok) return { ok: false, error: `Calibre answered ${response.status}: ${await response.text()}` };
  const body = asJson(await response.json());
  const ids = isObject(body) ? body["book_ids"] : undefined;
  if (!Array.isArray(ids)) return { ok: false, error: "Calibre sent no book_ids" };
  return { ok: true, books: ids.filter((id) => typeof id === "number") };
}

/** One call re-run: its Book ids and next cursor, or why it failed. */
async function rerun(runner: ToolRunner, call: RecordedCall) {
  const outcome = await runner.call(call);
  const books = bookIdsOf(outcome.structured);
  if (outcome.isError || books === undefined) return { error: outcome.text.slice(0, 200) };
  const next = outcome.structured?.["next_cursor"];
  return { books, next: typeof next === "string" ? next : undefined };
}

/** Every Book the query of a calibre_find_books call selects, page by page. */
async function allPages(runner: ToolRunner, call: RecordedCall): Promise<BookSet> {
  const { cursor: _, limit: __, ...args } = call.arguments;
  const books: number[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const found = await rerun(runner, {
      tool: call.tool,
      arguments: { ...args, limit: PAGE, ...(cursor !== undefined && { cursor }) },
    });
    if ("error" in found) return { ok: false, error: found.error };
    books.push(...found.books);
    cursor = found.next;
    if (cursor === undefined) return { ok: true, books };
  }
  return { ok: false, error: `more than ${MAX_PAGES} pages` };
}

/** The live ports: references through the Content Server at `serverUrl`, answers through `runner`. */
export function liveAccuracy(serverUrl: string, runner: ToolRunner): AccuracyPorts {
  return {
    reference: (expression) => referenceBooks(serverUrl, expression),
    async answer(call) {
      if (call.tool === "calibre_find_books") return allPages(runner, call);
      const found = await rerun(runner, call);
      return "error" in found ? { ok: false, error: found.error } : { ok: true, books: found.books };
    },
  };
}

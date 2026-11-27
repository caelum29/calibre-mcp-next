// Reads the JSON of Calibre's full-text search endpoints. `/fts/search` gives one row per (Book,
// Format) in rank order plus each Book's title and authors (pre-joined with " & "); `/fts/snippets`
// gives each Book's snippets, identical ones across Formats merged. Undefined when the body does
// not have that shape.
import type { BookSummary } from "../../domain/book/book.js";
import type { FtsIndexing, FtsMatches } from "../../domain/full-text/full-text-matches.js";
import type { JsonObject } from "../../domain/kernel/json.js";

const isRecord = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isCount = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0;

/** Each Book's id once, at the rank of its first (best) row. */
function rankedIds(results: unknown): number[] | undefined {
  if (!Array.isArray(results)) return undefined;
  const ids: number[] = [];
  for (const row of results) {
    const id = isRecord(row) ? row["book_id"] : undefined;
    if (!isCount(id)) return undefined;
    if (!ids.includes(id)) ids.push(id);
  }
  return ids;
}

function summaryOf(id: number, metadata: JsonObject): BookSummary {
  const entry = metadata[String(id)];
  const title = isRecord(entry) && typeof entry["title"] === "string" ? entry["title"] : `Book ${id}`;
  const authors = isRecord(entry) && typeof entry["authors"] === "string" ? entry["authors"] : "";
  // Calibre joins authors with " & " (authors_to_string); a name never contains it.
  return { id, title, authors: authors.split(" & ").filter(Boolean) };
}

function indexingOf(status: unknown): FtsIndexing {
  const left = isRecord(status) ? status["left"] : undefined;
  const total = isRecord(status) ? status["total"] : undefined;
  return { left: isCount(left) ? left : 0, total: isCount(total) ? total : 0 };
}

/** `/fts/search` → the matching Books, best first, each once. */
export function parseFtsMatches(json: unknown): FtsMatches | undefined {
  if (!isRecord(json)) return undefined;
  const ids = rankedIds(json["results"]);
  if (!ids) return undefined;
  const metadata = isRecord(json["metadata"]) ? json["metadata"] : {};
  return { books: ids.map((id) => summaryOf(id, metadata)), indexing: indexingOf(json["indexing_status"]) };
}

/** `/fts/snippets/<id>` → that Book's snippet texts; none when Calibre lists none for it. */
export function parseFtsSnippets(json: unknown, bookId: number): string[] | undefined {
  if (!isRecord(json) || !isRecord(json["snippets"])) return undefined;
  const list = json["snippets"][String(bookId)];
  if (list === undefined) return [];
  if (!Array.isArray(list)) return undefined;
  const texts = list.map((s) => (isRecord(s) ? s["text"] : undefined));
  return texts.every((t) => typeof t === "string") ? texts.filter((t) => t !== "") : undefined;
}

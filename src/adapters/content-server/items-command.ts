// Calibre's `items` command (#240, ADR-0037) as `/cdb/cmd/items/0` takes and answers it: the request for
// one rename or remove, and what its reply means. The command runs whole or fails, under one lock.
import type { ContentServerError } from "../../domain/content-server/content-server-error.js";
import { err, ok, type Result } from "../../domain/kernel/result.js";
import type { CategoryItemChange } from "../../domain/write/category-item-change.js";
import { reasonOf, type Answer, type TransportRequest } from "./http/transport.js";

/** The first Calibre with the command. */
const ITEMS_SINCE = "9.18";

/** The POST of one change: Calibre reads the command's arguments by position. */
export function itemsRequest(libraryId: string, change: CategoryItemChange): TransportRequest {
  const { action, field, item, newName = "", query = null } = change;
  return {
    method: "POST",
    target: `/cdb/cmd/items/0?library_id=${encodeURIComponent(libraryId)}`,
    body: { json: [action, field, [item], newName, query] },
  };
}

/** How many Books the change reached, or why Calibre made none. */
export function parseItemsAnswer(url: string, answer: Answer): Result<number, ContentServerError> {
  const { status, text } = answer;
  // Calibre looks the command up before the Library, so this 404 is never about the Library.
  if (status === 404 && text.includes("No module named")) {
    return err({ code: "calibre_too_old", retryable: false, url, needed: ITEMS_SINCE });
  }
  const reply = status === 200 ? replyOf(text) : undefined;
  if (reply === undefined) return err({ code: "bad_response", retryable: false, url, status });
  if (typeof reply === "number") return ok(reply);
  return err({ code: "server_error", retryable: false, url, status, reason: reasonOf(reply) });
}

/** The count of `{"result": [true, n]}`, or the message of a refusal or an exception; else undefined. */
function replyOf(text: string): number | string | undefined {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (typeof json !== "object" || json === null) return undefined;
  if ("err" in json) return typeof json.err === "string" ? json.err : undefined;
  if (!("result" in json) || !Array.isArray(json.result)) return undefined;
  const result: unknown[] = json.result;
  const [done, value] = result;
  if (done === true) return typeof value === "number" ? value : undefined;
  return done === false && typeof value === "string" ? value : undefined;
}

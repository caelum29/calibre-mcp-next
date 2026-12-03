// Calibre's `items` command (#240, ADR-0037): the arguments of one rename or remove, and the count it
// answers. The command runs whole or fails, under one lock.
import type { ContentServerError } from "../../domain/content-server/content-server-error.js";
import { err, ok, type Result } from "../../domain/kernel/result.js";
import type { CategoryItemChange } from "../../domain/write/category-item-change.js";
import { cdbRequest, readCdbAnswer, type CdbCommand } from "./cdb-command.js";
import type { Answer, TransportRequest } from "./http/transport.js";

const ITEMS: CdbCommand = { name: "items", version: 0, since: "9.18" };

/** The POST of one change. */
export function itemsRequest(libraryId: string, change: CategoryItemChange): TransportRequest {
  const { action, field, item, newName = "", query = null } = change;
  return cdbRequest(libraryId, ITEMS, [action, field, [item], newName, query]);
}

/** How many Books the change reached, or why Calibre made none. */
export function parseItemsAnswer(url: string, answer: Answer): Result<number, ContentServerError> {
  const reply = readCdbAnswer(url, ITEMS, answer);
  if (!reply.ok) return reply;
  const { status } = answer;
  if (!reply.value.done) {
    return err({ code: "server_error", retryable: false, url, status, reason: reply.value.message });
  }
  const { value } = reply.value;
  return typeof value === "number" ? ok(value) : err({ code: "bad_response", retryable: false, url, status });
}

// Calibre's `saved_searches` command (#499, shapes recorded by #497 on Calibre 9.21): list, add and
// remove of a Library's Saved searches over `/cdb/cmd`, the list on the read port and the changes, each
// sent once, on the write port (ADR-0025).
import type { ContentServer, ContentServerWrites } from "../../app/ports/content-server.js";
import type { ContentServerError } from "../../domain/content-server/content-server-error.js";
import type { JsonObject, JsonValue } from "../../domain/kernel/json.js";
import { err, ok, type Result } from "../../domain/kernel/result.js";
import type { NamedDefinition } from "../../domain/library/named-searches.js";
import { cdbRequest, readCdbResult, type CdbCommand } from "./cdb-command.js";
import type { Transport } from "./http/transport.js";

const SAVED_SEARCHES: CdbCommand = { name: "saved_searches", version: 0, since: "9.18" };

/** One attempt, 10 seconds, as set-fields (ADR-0025): the change is one preference of the Library. */
const CHANGE_TIMEOUT_MS = 10_000;

/** `savedSearches` over `transport`: a read, though Calibre asks for write access even to list. */
export function savedSearchesOver(transport: Transport): Pick<ContentServer, "savedSearches"> {
  return {
    async savedSearches(libraryId) {
      const outcome = await transport.read(cdbRequest(libraryId, SAVED_SEARCHES, ["list"]));
      if (!outcome.ok) return outcome;
      const result = readCdbResult(transport.url, SAVED_SEARCHES, outcome.value);
      if (!result.ok) return result;
      const definitions = definitionsOf(result.value);
      return definitions
        ? ok(definitions)
        : err({ code: "bad_response", retryable: false, url: transport.url, status: outcome.value.status });
    },
  };
}

/** `addSavedSearch` and `removeSavedSearch` over `transport`. */
export function savedSearchWritesOver(
  transport: Transport,
): Pick<ContentServerWrites, "addSavedSearch" | "removeSavedSearch"> {
  async function change(libraryId: string, args: JsonValue[]): Promise<Result<void, ContentServerError>> {
    const outcome = await transport.write(cdbRequest(libraryId, SAVED_SEARCHES, args), CHANGE_TIMEOUT_MS);
    if (!outcome.ok) return outcome;
    // Calibre answers null whether the name was there or not (#497): nothing more to read.
    const result = readCdbResult(transport.url, SAVED_SEARCHES, outcome.value);
    return result.ok ? ok(undefined) : result;
  }
  return {
    addSavedSearch: (libraryId, { name, expression }) => change(libraryId, ["add", name, expression]),
    removeSavedSearch: (libraryId, name) => change(libraryId, ["remove", name]),
  };
}

const isRecord = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Calibre's `{name: expression}` as definitions, in its order; undefined for any other shape. */
export function definitionsOf(value: unknown): NamedDefinition[] | undefined {
  if (!isRecord(value)) return undefined;
  const definitions: NamedDefinition[] = [];
  for (const [name, expression] of Object.entries(value)) {
    if (typeof expression !== "string") return undefined;
    definitions.push({ name, expression });
  }
  return definitions;
}

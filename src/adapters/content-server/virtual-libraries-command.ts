// Calibre's `virtual_libraries` command (#500, shapes recorded by #497 on Calibre 9.21): the list with
// Calibre's Book counts on the read port, and add, rename and remove, each sent once, on the write port
// (ADR-0025). Each answers `[done, value]`, a refusal with Calibre's words.
import type { ContentServer, ContentServerWrites } from "../../app/ports/content-server.js";
import type { ContentServerError } from "../../domain/content-server/content-server-error.js";
import type { JsonValue } from "../../domain/kernel/json.js";
import { err, ok, type Result } from "../../domain/kernel/result.js";
import type { CountedDefinition } from "../../domain/library/named-searches.js";
import { cdbRequest, readCdbAnswer, type CdbCommand } from "./cdb-command.js";
import type { Answer, Transport } from "./http/transport.js";

const VIRTUAL_LIBRARIES: CdbCommand = { name: "virtual_libraries", version: 0, since: "9.18" };

/** One attempt, 10 seconds, as set-fields (ADR-0025): the change is one preference of the Library. */
const CHANGE_TIMEOUT_MS = 10_000;

/** The value of a command that ran, or why it did not: Calibre's own refusal is a `server_error`. */
function valueOf(url: string, answer: Answer): Result<unknown, ContentServerError> {
  const reply = readCdbAnswer(url, VIRTUAL_LIBRARIES, answer);
  if (!reply.ok) return reply;
  if (reply.value.done) return ok(reply.value.value);
  const { message: reason } = reply.value;
  return err({ code: "server_error", retryable: false, url, status: answer.status, reason });
}

/** `virtualLibraryCounts` over `transport`: a read, though Calibre asks for write access even to list. */
export function virtualLibrariesOver(transport: Transport): Pick<ContentServer, "virtualLibraryCounts"> {
  return {
    async virtualLibraryCounts(libraryId) {
      const outcome = await transport.read(cdbRequest(libraryId, VIRTUAL_LIBRARIES, ["list"]));
      if (!outcome.ok) return outcome;
      const value = valueOf(transport.url, outcome.value);
      if (!value.ok) return value;
      const definitions = countedOf(value.value);
      return definitions
        ? ok(definitions)
        : err({ code: "bad_response", retryable: false, url: transport.url, status: outcome.value.status });
    },
  };
}

/** `addVirtualLibrary`, `renameVirtualLibrary` and `removeVirtualLibrary` over `transport`. */
export function virtualLibraryWritesOver(
  transport: Transport,
): Pick<ContentServerWrites, "addVirtualLibrary" | "renameVirtualLibrary" | "removeVirtualLibrary"> {
  async function change(libraryId: string, args: JsonValue[]): Promise<Result<void, ContentServerError>> {
    const outcome = await transport.write(cdbRequest(libraryId, VIRTUAL_LIBRARIES, args), CHANGE_TIMEOUT_MS);
    if (!outcome.ok) return outcome;
    const value = valueOf(transport.url, outcome.value);
    return value.ok ? ok(undefined) : value;
  }
  return {
    addVirtualLibrary: (libraryId, { name, expression, replace }) =>
      change(libraryId, ["add", name, expression, replace]),
    renameVirtualLibrary: (libraryId, name, newName) => change(libraryId, ["rename", name, newName]),
    removeVirtualLibrary: (libraryId, name) => change(libraryId, ["remove", name]),
  };
}

const isCounted = (value: unknown): value is [string, number | null] =>
  Array.isArray(value) &&
  value.length === 2 &&
  typeof value[0] === "string" &&
  (value[1] === null || typeof value[1] === "number");

/** Calibre's `{name: [expression, count]}` as definitions, in its order; undefined for any other shape. */
function countedOf(value: unknown): CountedDefinition[] | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  const definitions: CountedDefinition[] = [];
  for (const [name, counted] of Object.entries(value)) {
    if (!isCounted(counted)) return undefined;
    definitions.push({ name, expression: counted[0], bookCount: counted[1] });
  }
  return definitions;
}

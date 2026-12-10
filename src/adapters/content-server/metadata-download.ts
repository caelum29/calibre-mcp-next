// Calibre's `/metadata-download` routes (#457, Calibre 9.19+): start one lookup of a Book's metadata,
// poll it until Calibre's sources are done, and read what they found. Shapes as #457 recorded them on
// Calibre 9.20 (docs/research/metadata-download.md); the routes are in `srv/metadata_download.py`.
import type { ContentServer } from "../../app/ports/content-server.js";
import type { ContentServerError } from "../../domain/content-server/content-server-error.js";
import {
  METADATA_LOOKUP_SINCE,
  type LookupCandidate,
  type LookupQuery,
  type MetadataLookup,
} from "../../domain/curation/metadata-lookup.js";
import type { JsonObject, JsonValue } from "../../domain/kernel/json.js";
import { err, ok, type Result } from "../../domain/kernel/result.js";
import type { Clock } from "./http/clock.js";
import { reasonOf, serverError, type Answer, type Transport } from "./http/transport.js";

/** How often a running lookup is asked about: Calibre's own browser client polls about as often. */
const LOOKUP_POLL_MS = 1000;
/**
 * How long a lookup may run before it is aborted. Calibre 9.20 took 23 to 58 s on the Test library
 * (#457); the MCP client's own tool timeout is 60 s by default, so the call must end before it.
 */
const LOOKUP_WAIT_MS = 50_000;

/** One `/metadata-download` route of one Library. */
const route = (path: string, libraryId: string): string =>
  `/metadata-download/${path}/${encodeURIComponent(libraryId)}`;

/** The port's Metadata lookup call, sent through `transport`, waiting on `clock`. */
export function lookupMetadataOver(transport: Transport, clock: Clock): Pick<ContentServer, "lookupMetadata"> {
  const { url } = transport;

  /**
   * A status or abort POST, retried as any read: it changes nothing in the Library. A retry after a
   * lost answer that carried the results finds the lookup forgotten, a 404 `bad_response`.
   */
  const post = (target: string) => transport.read({ method: "POST", target });

  async function start(
    libraryId: string,
    bookId: number,
    query: LookupQuery,
  ): Promise<Result<number, ContentServerError>> {
    const target = route(`start/${bookId}`, libraryId);
    // Not retried on a 5xx: Calibre may have started the job, and each one counts against its limit of three.
    const outcome = await transport.read({ method: "POST", target, body: { json: requestOf(query) } }, false);
    return outcome.ok ? readStart(url, outcome.value) : outcome;
  }

  /** Polls job `jobId` until it ends; one still running after LOOKUP_WAIT_MS is aborted. */
  async function wait(libraryId: string, jobId: number): Promise<Result<MetadataLookup, ContentServerError>> {
    const status = route(`status/${jobId}`, libraryId);
    const startedAt = clock.now();
    for (;;) {
      const outcome = await post(status);
      const read = outcome.ok ? readStatus(url, outcome.value) : outcome;
      if (!read.ok) return read;
      if (read.value !== "running") return ok(read.value);
      if (clock.now() - startedAt >= LOOKUP_WAIT_MS) {
        // Calibre would kill the abandoned job only after five minutes, holding one of the three places meanwhile.
        await post(`${status}?abort=1`);
        return err({ code: "timeout", retryable: true, url, attempts: 1 });
      }
      await clock.sleep(LOOKUP_POLL_MS);
    }
  }

  return {
    async lookupMetadata(libraryId, bookId, query) {
      const job = await start(libraryId, bookId, query);
      return job.ok ? wait(libraryId, job.value) : job;
    },
  };
}

/** The request body: only the parts the query has, as Calibre reads a missing one as none. */
function requestOf({ title, authors, identifiers }: LookupQuery): JsonObject {
  return {
    ...(title !== undefined && { title }),
    ...(authors !== undefined && { authors }),
    ...(identifiers !== undefined && { identifiers }),
  };
}

/** A refusal both routes share: 403 without write access. */
const refusalOf = (url: string, answer: Answer): ContentServerError | undefined =>
  answer.status === 403
    ? { code: "write_access_denied", retryable: false, url, reason: reasonOf(answer.text) }
    : undefined;

/** The job id of a started lookup, or why Calibre started none. */
function readStart(url: string, answer: Answer): Result<number, ContentServerError> {
  const { status, text } = answer;
  const refused = refusalOf(url, answer);
  if (refused) return err(refused);
  // A Calibre before 9.19 has no such route: its router answers 404 with an empty body, where a
  // missing Book or Library is a 404 that says so.
  if (status === 404 && text.trim() === "") {
    return err({ code: "calibre_too_old", retryable: false, url, needed: METADATA_LOOKUP_SINCE });
  }
  // three lookups of this login already run: a retry after they end can succeed
  if (status === 429 || status >= 500) return err(serverError(url, status));
  const jobId = status === 200 ? objectOf(text)?.["job_id"] : undefined;
  return Number.isSafeInteger(jobId) && typeof jobId === "number"
    ? ok(jobId)
    : err({ code: "bad_response", retryable: false, url, status });
}

/** What a status answer says: still running, the lookup's results, or why there are none. */
function readStatus(url: string, answer: Answer): Result<MetadataLookup | "running", ContentServerError> {
  const { status, text } = answer;
  const refused = refusalOf(url, answer);
  if (refused) return err(refused);
  const json = status === 200 ? objectOf(text) : undefined;
  const bad = err<ContentServerError>({ code: "bad_response", retryable: false, url, status });
  if (!json) return bad;
  if (json["running"] === true) return ok("running");
  if (json["ok"] === false) {
    return err({ code: "server_error", retryable: false, url, status, reason: failureOf(json) });
  }
  const lookup = lookupOf(json);
  return lookup ? ok(lookup) : bad;
}

/** Why a finished job has no results: Calibre aborted it, or the last line of its traceback. */
function failureOf(json: JsonObject): string {
  if (json["was_aborted"] === true) return "Calibre aborted the metadata lookup";
  const traceback = typeof json["traceback"] === "string" ? json["traceback"] : "";
  const lines = traceback.split("\n").filter((line) => line.trim() !== "");
  return reasonOf(lines.at(-1) ?? "the metadata lookup failed");
}

/** `{results, ignore_fields}` of a finished job; undefined for any other shape. */
function lookupOf(json: JsonObject): MetadataLookup | undefined {
  const { results, ignore_fields: ignored } = json;
  if (!Array.isArray(results) || !isStringList(ignored) || !results.every(isResult)) return undefined;
  return { candidates: results.map(candidateOf), ignoredFields: ignored };
}

/** One result as Calibre sends it (`DownloadedMetadata`); a key it leaves out is a Field no source gave. */
interface RawResult {
  title?: string;
  authors?: string[];
  publisher?: string;
  pubdate?: string;
  series?: string;
  series_index?: number;
  rating?: number;
  tags?: string[];
  identifiers?: Record<string, string>;
  languages?: string[];
  comments?: string;
}

const isString = (value: JsonValue): value is string => typeof value === "string";
const isNumber = (value: JsonValue): value is number => typeof value === "number";
const isStringList = (value: JsonValue | undefined): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === "string");
const isStringMap = (value: JsonValue): value is Record<string, string> =>
  isRecord(value) && Object.values(value).every((item) => typeof item === "string");

/** The type each Field of a result must have when present. */
const RESULT_FIELDS: Record<keyof RawResult, (value: JsonValue) => boolean> = {
  title: isString,
  authors: isStringList,
  publisher: isString,
  pubdate: isString,
  series: isString,
  series_index: isNumber,
  rating: isNumber,
  tags: isStringList,
  identifiers: isStringMap,
  languages: isStringList,
  comments: isString,
};

function isResult(value: JsonValue): value is RawResult & JsonObject {
  if (!isRecord(value)) return false;
  return Object.entries(RESULT_FIELDS).every(([key, holds]) => {
    const field = value[key];
    return field === undefined || holds(field);
  });
}

/** A result in this server's units: the day as `published`, the rating in stars (Calibre sends 0 to 10). */
function candidateOf(result: RawResult): LookupCandidate {
  const { title, authors, publisher, pubdate, series, series_index: index = 1, rating } = result;
  const { tags, identifiers, languages, comments } = result;
  return {
    ...(title !== undefined && { title }),
    ...(authors !== undefined && { authors }),
    ...(publisher !== undefined && { publisher }),
    ...(pubdate !== undefined && { published: pubdate }),
    ...(series !== undefined && { series: { name: series, index } }),
    ...(rating !== undefined && { rating: rating / 2 }),
    ...(tags !== undefined && { tags }),
    ...(identifiers !== undefined && { identifiers }),
    ...(languages !== undefined && { languages }),
    ...(comments !== undefined && { comments }),
  };
}

const isRecord = (value: JsonValue | undefined): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** What JSON.parse gave is an object: JSON has no other kind of object. */
const isParsedObject = (json: unknown): json is JsonObject =>
  typeof json === "object" && json !== null && !Array.isArray(json);

/** The JSON object `text` holds; undefined when it holds none. */
function objectOf(text: string): JsonObject | undefined {
  try {
    const json: unknown = JSON.parse(text);
    return isParsedObject(json) ? json : undefined;
  } catch {
    return undefined;
  }
}

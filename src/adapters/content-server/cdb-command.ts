// Calibre's `/cdb/cmd` route (#291): how a command is sent and what Calibre's answer means, for the read
// and the write port alike. Each command's own file keeps its arguments and the check of its value.
// Modelled on `cdb_run` in Calibre v9.19.0 `srv/cdb.py`.
import type { ContentServerError } from "../../domain/content-server/content-server-error.js";
import type { JsonValue } from "../../domain/kernel/json.js";
import { err, ok, type Result } from "../../domain/kernel/result.js";
import { reasonOf, type Answer, type TransportRequest } from "./http/transport.js";

/** One command module of Calibre: its name, its version there, and the first Calibre that has it. */
export interface CdbCommand {
  name: string;
  version: number;
  since: string;
}

/** What a command that ran answered: its value, unchecked, or Calibre's own words for refusing, shortened. */
export type CdbReply = { done: true; value: unknown } | { done: false; message: string };

/** The route of one command module at one version, in one Library. */
export const cdbTarget = (libraryId: string, name: string, version: number): string =>
  `/cdb/cmd/${name}/${version}?library_id=${encodeURIComponent(libraryId)}`;

/** The POST of one command: Calibre reads its arguments by position. */
export function cdbRequest(libraryId: string, command: CdbCommand, args: JsonValue[]): TransportRequest {
  return { method: "POST", target: cdbTarget(libraryId, command.name, command.version), body: { json: args } };
}

/** What Calibre's answer to `command` means, whichever port sent it, for a command that answers `[done, value]`. */
export function readCdbAnswer(url: string, command: CdbCommand, answer: Answer): Result<CdbReply, ContentServerError> {
  const result = readCdbResult(url, command, answer);
  if (!result.ok) return result;
  const reply = Array.isArray(result.value) ? replyOf(result.value) : undefined;
  return reply ? ok(reply) : err({ code: "bad_response", retryable: false, url, status: answer.status });
}

/** The unchecked `result` of Calibre's answer to `command`, for one that answers no `[done, value]` (`saved_searches`). */
export function readCdbResult(url: string, command: CdbCommand, answer: Answer): Result<unknown, ContentServerError> {
  const { status, text } = answer;
  // The write transport maps its own 403; the read transport hands it over, and it means the same here.
  if (status === 403) return err({ code: "write_access_denied", retryable: false, url, reason: reasonOf(text) });
  // Calibre looks the command up before the Library, so this 404 is never about the Library.
  if (status === 404 && text.includes("No module named")) {
    return err({ code: "calibre_too_old", retryable: false, url, needed: command.since });
  }
  const body = status === 200 ? bodyOf(text) : undefined;
  if (body === undefined) return err({ code: "bad_response", retryable: false, url, status });
  if ("failure" in body) {
    return err({ code: "server_error", retryable: false, url, status, reason: reasonOf(body.failure) });
  }
  return ok(body.result);
}

/** The value of `{"result"}`, or the message of `{"err", "tb"}`; undefined for anything else. */
function bodyOf(text: string): { result: unknown } | { failure: string } | undefined {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (typeof json !== "object" || json === null) return undefined;
  if ("err" in json) return typeof json.err === "string" ? { failure: json.err } : undefined;
  return "result" in json ? { result: json.result } : undefined;
}

function replyOf([done, value]: unknown[]): CdbReply | undefined {
  // JSON has no undefined: a value that is undefined is one the list does not hold.
  if (done === true && value !== undefined) return { done, value };
  return done === false && typeof value === "string" ? { done, message: reasonOf(value) } : undefined;
}

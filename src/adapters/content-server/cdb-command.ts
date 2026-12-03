// Calibre's `/cdb/cmd` route (#291): how a command is sent and what Calibre's answer means, for the read
// and the write port alike. Each command's own file keeps its arguments and the check of its value.
// Modelled on `cdb_run` in Calibre v9.19.0 `srv/cdb.py`.
import type { ContentServerError } from "../../domain/content-server/content-server-error.js";
import type { JsonValue } from "../../domain/kernel/json.js";
import type { Result } from "../../domain/kernel/result.js";
import type { Answer, TransportRequest } from "./http/transport.js";

/** One command module of Calibre: its name, its version there, and the first Calibre that has it. */
export interface CdbCommand {
  name: string;
  version: number;
  since: string;
}

/** What a command that ran answered: its value, unchecked, or Calibre's own words for refusing. */
export type CdbReply = { done: true; value: unknown } | { done: false; message: string };

/** The POST of one command: Calibre reads its arguments by position. */
export function cdbRequest(_libraryId: string, _command: CdbCommand, _args: JsonValue[]): TransportRequest {
  throw new Error("not implemented");
}

/** What Calibre's answer to `command` means, whichever port sent it. */
export function readCdbAnswer(
  _url: string,
  _command: CdbCommand,
  _answer: Answer,
): Result<CdbReply, ContentServerError> {
  throw new Error("not implemented");
}

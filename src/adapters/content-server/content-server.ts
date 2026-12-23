// The ContentServer port over HTTP (ADR-0002), composed of one builder per capability (ADR-0046):
// this file only builds the reads they share (adapter-reads.ts) from the one transport in http/
// (ADR-0025), which owns the login, timeouts and retries, and spreads the builders into the port.
// A capability's endpoints and what their answers mean are in its own builder's file; expected
// failures are ContentServerError values (ADR-0016).
import type { ContentServer, ContentServerSettings } from "../../app/ports/content-server.js";
import type { ServerLog } from "../../app/ports/log.js";
import { adapterReadsOver } from "./adapter-reads.js";
import { annotationsOver } from "./annotations.js";
import { bookFilesOver } from "./book-files.js";
import { bookRecordsOver } from "./book-records.js";
import { categoriesOver } from "./categories.js";
import { fullTextOver } from "./fts-search.js";
import { realClock, type Clock } from "./http/clock.js";
import { createTransport, type RetryLog, type Transport } from "./http/transport.js";
import { libraryOver } from "./library.js";
import { lookupMetadataOver } from "./metadata-download.js";
import { notesOver } from "./notes.js";
import { savedSearchesOver } from "./saved-searches-command.js";
import { virtualLibrariesOver } from "./virtual-libraries-command.js";

/** The Server log events the Content Server adapter writes: the transport's retries, and #430's datatypes. */
export type ContentServerLog = RetryLog & Pick<ServerLog, "unknownDatatype">;

// For callers that read no log; the composition root always passes the real one.
export const NO_RETRY_LOG: ContentServerLog = {
  contentServerRetry: () => undefined,
  contentServerGaveUp: () => undefined,
  unknownDatatype: () => undefined,
};

/** The ContentServer port over HTTP, reporting retries, give-ups and unknown datatypes to `log`, timed by `clock`. */
export function createContentServer(
  settings: ContentServerSettings,
  log: ContentServerLog = NO_RETRY_LOG,
  clock: Clock = realClock,
): ContentServer {
  return contentServerOver(createTransport(settings, log, clock), log, clock);
}

/**
 * The ContentServer port over a transport another port may share (ADR-0025: one login per process),
 * naming a custom column of a datatype it does not know to `log` (#430), waiting for a metadata
 * lookup on `clock` (#457).
 */
export function contentServerOver(
  transport: Transport,
  log: Pick<ServerLog, "unknownDatatype">,
  clock: Clock = realClock,
): ContentServer {
  const reads = adapterReadsOver(transport, log);
  return {
    ...libraryOver(transport, reads),
    ...savedSearchesOver(transport),
    ...virtualLibrariesOver(transport),
    ...bookRecordsOver(reads),
    ...bookFilesOver(transport, reads),
    ...fullTextOver(transport, reads),
    ...annotationsOver(transport),
    ...notesOver(transport, reads),
    ...categoriesOver(reads),
    ...lookupMetadataOver(transport, clock),
  };
}

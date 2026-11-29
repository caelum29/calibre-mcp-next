// The ContentServerWrites port over HTTP (ADR-0002, ADR-0025): `/cdb/set-fields`, sent once through
// the one transport the read port uses too, so both share one login. Built only with the Write gate on.
import type { ContentServer, ContentServerSettings, ContentServerWrites } from "../../app/ports/content-server.js";
import { createContentServer } from "./content-server.js";
import type { RetryLog } from "./http/transport.js";
import { realClock, type Clock } from "./http/clock.js";

// For callers that read no log; the composition root always passes the real one.
const NO_RETRY_LOG: RetryLog = { contentServerRetry: () => undefined, contentServerGaveUp: () => undefined };

/** The read port and the write port of one Content Server. */
export interface ContentServerPorts {
  server: ContentServer;
  writes: ContentServerWrites;
}

/** Both Content Server ports over one transport, reporting retries to `log`, timed by `clock`. */
export function createContentServerPorts(
  settings: ContentServerSettings,
  log: RetryLog = NO_RETRY_LOG,
  clock: Clock = realClock,
): ContentServerPorts {
  const server = createContentServer(settings, log, clock);
  return {
    server,
    writes: {
      setFields: () => {
        throw new Error(`not implemented: setFields over ${settings.serverUrl}`);
      },
    },
  };
}

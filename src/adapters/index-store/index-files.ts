// The Index files of this server, one per Library, in the Data directory (ADR-0067).
import type { DatabaseSync } from "node:sqlite";
import type { EmbedderDescription } from "../../app/ports/embedder.js";
import type { IndexError } from "../../domain/index-file/index-error.js";
import type { WriterClaimState } from "../../domain/index-file/writer-claim.js";
import type { Result } from "../../domain/kernel/result.js";

/** The Index file of a Library: where it is, a connection to it, and a look that changes nothing. */
export interface IndexFiles {
  /** Its full path; there may be no file yet. */
  pathOf(libraryId: string): string;
  /** A connection to an Index that can be used; with `create`, to a new one when there is none. */
  open(libraryId: string, options: { create: boolean }): Result<DatabaseSync, IndexError>;
  /** Whether it can be used, and the row of the Writer's claim, for a diagnosis that must not wait. */
  look(libraryId: string): Result<{ claim?: WriterClaimState & { heartbeatAt: number } }, IndexError>;
}

export interface IndexFilesSetting {
  dataDir: string;
  embedder: EmbedderDescription;
  /** How long a search or a write waits for the lock of another process, in ms. */
  busyTimeoutMs?: number;
}

export function createIndexFiles({ dataDir }: IndexFilesSetting): IndexFiles {
  const notYet = (): never => {
    throw new Error(`not implemented: an Index file in ${dataDir}`);
  };
  return { pathOf: () => dataDir, open: notYet, look: notYet };
}

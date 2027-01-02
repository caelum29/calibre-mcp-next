// The Index files of this server, one per Library, in the Data directory (ADR-0067).
import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type { EmbedderDescription } from "../../app/ports/embedder.js";
import type { IndexError } from "../../domain/index-file/index-error.js";
import type { WriterClaimState } from "../../domain/index-file/writer-claim.js";
import { ok, type Result } from "../../domain/kernel/result.js";
import { lookInto } from "./index-identity.js";
import { BUSY_TIMEOUT_MS, openIndex } from "./open-index.js";
import { onFile } from "./sqlite-failure.js";
import { readClaim } from "./sqlite/claim-row.js";

/** The Index file of a Library: where it is, a connection to it, and a look that changes nothing. */
export interface IndexFiles {
  /** Its full path; there may be no file yet. */
  pathOf(libraryId: string): string;
  /** A connection to an Index that can be used; with `create`, to a new one when there is none. */
  open(libraryId: string, options: { create: boolean }): Result<DatabaseSync, IndexError>;
  /** Whether it can be used, and who writes into it at `now`, for a diagnosis that must not wait long. */
  look(libraryId: string, now: number): Result<{ writer?: WriterClaimState }, IndexError>;
}

export interface IndexFilesSetting {
  dataDir: string;
  embedder: EmbedderDescription;
  /** How long a search or a write waits for the lock of another process, in ms. */
  busyTimeoutMs?: number;
}

// Not `index`: at 1.0 the Old server's folder of that name lies in the same Data directory (ADR-0067).
const FOLDER = "library-indexes";
/** `calibre_status` must not stand still for a lock (calibre-mcp #442). */
const LOOK_TIMEOUT_MS = 200;
/** Where the Index files lie below `dataDir`. */
export const indexFolder = (dataDir: string): string => join(dataDir, FOLDER);

// with 4 bytes for a character the name stays below the 255 of a file system
const READABLE_CHARS = 48;

/** A readable form of the Library ID, and a hash that keeps `Books`, `books`, `a:b` and `a_b` apart on every disk. */
function fileName(libraryId: string): string {
  // a dot goes too: `.x` is hidden, and Windows takes `con.x` for a device
  const safe = libraryId.replaceAll(/[^\p{L}\p{M}\p{N}_-]/gu, "_");
  const readable = Array.from(safe).slice(0, READABLE_CHARS).join("");
  const hash = createHash("sha256").update(libraryId).digest("hex").slice(0, 12);
  return `${readable}-${hash}.sqlite`;
}

/** The Index files below `dataDir`, of Indexes made with the model of `embedder`. Nothing is made before a claim. */
export function createIndexFiles({
  dataDir,
  embedder,
  busyTimeoutMs = BUSY_TIMEOUT_MS,
}: IndexFilesSetting): IndexFiles {
  const pathOf = (libraryId: string) => join(indexFolder(dataDir), fileName(libraryId));
  const identity = (libraryId: string, waitMs = busyTimeoutMs) => ({ libraryId, embedder, busyTimeoutMs: waitMs });

  function open(libraryId: string): Result<DatabaseSync, IndexError> {
    const file = pathOf(libraryId);
    const wanted = identity(libraryId);
    return lookInto(file, { wanted, read: () => openIndex(file, wanted) });
  }

  return {
    pathOf,
    open: (libraryId, { create }) => {
      const file = pathOf(libraryId);
      return onFile(file, () => {
        const opened = open(libraryId);
        if (!create || opened.ok || opened.error.code !== "index_missing") return opened;
        mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
        openIndex(file, identity(libraryId)).close();
        // looked at again, as another process may have made it in the same moment
        return open(libraryId);
      });
    },
    look: (libraryId, now) => {
      const file = pathOf(libraryId);
      const wanted = identity(libraryId, Math.min(busyTimeoutMs, LOOK_TIMEOUT_MS));
      return onFile(file, () => {
        const claim = lookInto(file, { wanted, read: (db) => readClaim(db, now) });
        return claim.ok ? ok({ ...(claim.value && { writer: claim.value }) }) : claim;
      });
    },
  };
}

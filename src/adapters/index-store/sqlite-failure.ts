// Which errors of node:sqlite say something about the file or the disk, and not about a bug (ADR-0016).
import { dirname } from "node:path";
import type { IndexError } from "../../domain/index-file/index-error.js";
import { err, type Result } from "../../domain/kernel/result.js";

// https://sqlite.org/rescode.html; an extended code keeps the primary one in its low byte
const SQLITE_BUSY = 5;
const SQLITE_CORRUPT = 11;
const SQLITE_FULL = 13;
const SQLITE_NOTADB = 26;

function indexErrorOf(error: unknown, file: string): IndexError | undefined {
  if (!(error instanceof Error && "errcode" in error)) return undefined;
  switch (Number(error.errcode) & 0xff) {
    case SQLITE_BUSY:
      return { code: "index_busy", file };
    case SQLITE_CORRUPT:
    case SQLITE_NOTADB:
      return { code: "index_damaged", file, reason: error.message };
    case SQLITE_FULL:
      return { code: "disk_full", folder: dirname(file) };
    default:
      return undefined;
  }
}

/** What `fn` answers, or what the state of `file` or of the disk made of it; a bug is thrown on. */
export function onFile<T>(file: string, fn: () => Result<T, IndexError>): Result<T, IndexError> {
  try {
    return fn();
  } catch (error) {
    const failure = indexErrorOf(error, file);
    if (!failure) throw error;
    return err(failure);
  }
}

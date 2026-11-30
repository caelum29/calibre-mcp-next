// Port of the local file adapter (src/adapters/local-files/): the files calibre_add_books may read,
// only inside the add roots (CALIBRE_MCP_ADD_ROOTS), checked before any byte is read (#33).
import type { Result } from "../../domain/kernel/result.js";
import type { PathRefusal } from "../../domain/write/add-books.js";

/** A local file inside an add root, read whole. */
export interface LocalFile {
  /** The real path, links resolved. */
  path: string;
  /** The file name, extension included. */
  name: string;
  bytes: Uint8Array<ArrayBuffer>;
}

/** Local files a Write call may read. */
export interface LocalFiles {
  /**
   * The file at `path` when it resolves, links included, to a regular file inside an add root. A
   * path outside every root is refused before anything of it is read.
   */
  open(path: string): Promise<Result<LocalFile, PathRefusal>>;
}

/** DI token for {@link LocalFiles}. */
export const LOCAL_FILES = Symbol("LocalFiles");

// Port of the local file adapter (src/adapters/local-files/): the files calibre_add_books may read,
// only inside the Add roots (CALIBRE_MCP_ADD_ROOTS), checked before any byte is read (#33), and the
// walk of a folder for a Folder import (ADR-0047, #571).
import type { Result } from "../../domain/kernel/result.js";
import type { PathRefusal } from "../../domain/write/add-books.js";
import type { FolderListing, FolderRefusal } from "../../domain/write/add-folder.js";

/** A local file inside an Add root, read whole. */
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
   * The file at `path` when it resolves, links included, to a regular file inside an Add root. A
   * path outside every root is refused before anything of it is read. A file that cannot be read is
   * refused too, never thrown: `file_not_found` when it is gone, else `file_unreadable`.
   */
  open(path: string): Promise<Result<LocalFile, PathRefusal>>;

  /**
   * The ebook files under `folder`, recursively and in path order, and the counts of what was
   * skipped (the rules of `domain/write/add-folder.ts`). `folder` must be an Add root or inside one
   * by its real path; nothing outside it is listed, and a link leading out of the folder's own
   * Add root is skipped. No file is read.
   */
  walk(folder: string): Promise<Result<FolderListing, FolderRefusal>>;
}

/** DI token for {@link LocalFiles}. */
export const LOCAL_FILES = Symbol("LocalFiles");

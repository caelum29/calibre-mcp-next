// LocalFiles adapter (#33): the files calibre_add_books may read. A path is resolved with realpath,
// links included, and read only when that real path is a regular file inside an add root
// (CALIBRE_MCP_ADD_ROOTS), so `..` and a link out of a root are refused before any byte is read.
import type { LocalFiles } from "../../app/ports/local-files.js";

/** LocalFiles over the file system, limited to `roots`. */
export function createLocalFiles(roots: readonly string[]): LocalFiles {
  return {
    open: (path) => Promise.reject(new Error(`not implemented: open(${path}) in ${roots.length} roots`)),
  };
}

// LocalFiles adapter (#33): the files calibre_add_books may read. A path is resolved with realpath,
// links included, and read only when that real path is a regular file inside an add root
// (CALIBRE_MCP_ADD_ROOTS), so `..` and a link out of a root are refused before any byte is read.
// Ported from calibre-mcp src/tools/add-path.ts.
import { readFile, realpath, stat } from "node:fs/promises";
import { basename, resolve, sep } from "node:path";
import type { LocalFile, LocalFiles } from "../../app/ports/local-files.js";
import { err, ok, type Result } from "../../domain/kernel/result.js";
import type { PathRefusal } from "../../domain/write/add-books.js";
import type { FolderListing, FolderRefusal } from "../../domain/write/add-folder.js";

/** The real path, or undefined when nothing is there. */
async function realPathOf(path: string): Promise<string | undefined> {
  try {
    return await realpath(resolve(path));
  } catch {
    return undefined;
  }
}

/** Whether `real` is a regular file. */
async function isFile(real: string): Promise<boolean> {
  try {
    return (await stat(real)).isFile();
  } catch {
    return false;
  }
}

/** LocalFiles over the file system, limited to `roots`. */
export function createLocalFiles(roots: readonly string[]): LocalFiles {
  return {
    async open(path: string): Promise<Result<LocalFile, PathRefusal>> {
      // A root's own links are resolved too; a root that does not exist contains nothing.
      const realRoots = (await Promise.all(roots.map(realPathOf))).filter((root) => root !== undefined);
      const real = await realPathOf(path);
      // An existing file is judged by its real path, links resolved; a missing one by where its path points.
      const where = real ?? resolve(path);
      if (!realRoots.some((root) => where.startsWith(root + sep))) {
        return err({ code: "path_not_allowed", path, roots: [...roots] });
      }
      if (real === undefined || !(await isFile(real))) return err({ code: "file_not_found", path });
      return ok({ path: real, name: basename(real), bytes: new Uint8Array(await readFile(real)) });
    },
    walk(folder: string): Promise<Result<FolderListing, FolderRefusal>> {
      throw new Error(`not implemented: walk(${folder}) over ${roots.length} roots`);
    },
  };
}

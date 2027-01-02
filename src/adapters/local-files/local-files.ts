// LocalFiles adapter (#33): the files calibre_add_books may read. A path is resolved with realpath,
// links included, and read only when that real path is a regular file inside an Add root
// (CALIBRE_MCP_ADD_ROOTS), so `..` and a link out of a root are refused before any byte is read.
// A folder is walked by folder-walk.ts under the same rule (ADR-0047). Ported from calibre-mcp
// src/tools/add-path.ts.
import { readFile, stat } from "node:fs/promises";
import { basename, resolve } from "node:path";
import type { LocalFile, LocalFiles } from "../../app/ports/local-files.js";
import { err, ok, type Result } from "../../domain/kernel/result.js";
import type { PathRefusal } from "../../domain/write/add-books.js";
import type { FolderListing, FolderRefusal } from "../../domain/write/add-folder.js";
import { walkFolder } from "./folder-walk.js";
import { isInside, realPathOf, realRootsOf } from "./real-paths.js";

/** Whether `real` is a regular file. */
async function isFile(real: string): Promise<boolean> {
  try {
    return (await stat(real)).isFile();
  } catch {
    return false;
  }
}

/** Why the read of a file that passed the check failed (#868): the system's error never leaves the adapter. */
function readRefusal(error: unknown, path: string): PathRefusal {
  const code = error instanceof Error && "code" in error ? error.code : undefined;
  if (code === "ENOENT") return { code: "file_not_found", path };
  if (code === "EACCES" || code === "EPERM") return { code: "file_unreadable", path, reason: "denied" };
  const reason = code === "ERR_FS_FILE_TOO_LARGE" ? "too_large" : "read_failed";
  return { code: "file_unreadable", path, reason };
}

/** LocalFiles over the file system, limited to `roots`. */
export function createLocalFiles(roots: readonly string[]): LocalFiles {
  return {
    async open(path: string): Promise<Result<LocalFile, PathRefusal>> {
      // A root's own links are resolved too; a root that does not exist contains nothing.
      const realRoots = await realRootsOf(roots);
      const real = await realPathOf(path);
      // An existing file is judged by its real path, links resolved; a missing one by where its path points.
      if (!isInside(real ?? resolve(path), realRoots)) {
        return err({ code: "path_not_allowed", path, roots: [...roots] });
      }
      if (real === undefined || !(await isFile(real))) return err({ code: "file_not_found", path });
      try {
        return ok({ path: real, name: basename(real), bytes: new Uint8Array(await readFile(real)) });
      } catch (error) {
        return err(readRefusal(error, path));
      }
    },
    async walk(folder: string): Promise<Result<FolderListing, FolderRefusal>> {
      return walkFolder(folder, { roots, realRoots: await realRootsOf(roots) });
    },
  };
}

// The same_file check of a Folder import (#573, ADR-0047): is a file of the folder byte for byte an
// earlier one? Only a file of the same size can be, so no other file is read again or hashed. Every
// page walks the whole folder, so the earlier file is found whichever page took it: no hash travels in
// the Cursor, and hashes are kept for one page only. No I/O of its own: the use-case passes the read in.
import type { FolderFile } from "./add-folder.js";

/** The bytes of the file at a path, or undefined when it can no longer be read: it then matches nothing. */
export type FolderRead = (path: string) => Promise<Uint8Array<ArrayBuffer> | undefined>;

/** The relative path of the first earlier file holding `bytes`, the content of `file`; undefined when none does. */
export type SameFileCheck = (file: FolderFile, bytes: Uint8Array<ArrayBuffer>) => Promise<string | undefined>;

async function sha256Hex(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** The same_file check over one page of `folder`, the walk's whole listing in path order. */
export function sameFileCheck(folder: readonly FolderFile[], read: FolderRead): SameFileCheck {
  const hashes = new Map<string, string>();
  const keep = async (path: string, bytes: Uint8Array<ArrayBuffer>): Promise<string> => {
    const hash = await sha256Hex(bytes);
    hashes.set(path, hash);
    return hash;
  };
  const hashAt = async (path: string): Promise<string | undefined> => {
    const known = hashes.get(path);
    if (known !== undefined) return known;
    const bytes = await read(path);
    return bytes && keep(path, bytes);
  };
  return async (file, bytes) => {
    const candidates = folder.slice(0, folder.indexOf(file)).filter((earlier) => earlier.size === file.size);
    if (candidates.length === 0) return undefined;
    const own = await keep(file.path, bytes);
    for (const earlier of candidates) {
      if ((await hashAt(earlier.path)) === own) return earlier.relativePath;
    }
    return undefined;
  };
}

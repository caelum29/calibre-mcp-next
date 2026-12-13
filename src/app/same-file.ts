// The same_file check of a Folder import (#573, ADR-0047): is a file of the folder byte for byte an
// earlier one? Every page walks the whole folder, so the earlier file is found whichever page took it,
// and is read again: no hash travels in the Cursor, and hashes are kept for one page only.
import type { FolderFile } from "../domain/write/add-folder.js";
import { earlierOfSameSize, sha256Hex } from "../domain/write/same-file.js";
import type { LocalFiles } from "./ports/local-files.js";

/** The relative path of the first earlier file holding `bytes`, the content of `file`; undefined when none does. */
export type SameFileCheck = (file: FolderFile, bytes: Uint8Array<ArrayBuffer>) => Promise<string | undefined>;

/** The same_file check over one page of `folder`, the walk's whole listing. */
export function sameFileCheck(files: LocalFiles, folder: readonly FolderFile[]): SameFileCheck {
  const hashes = new Map<string, string>();
  const keep = async (path: string, bytes: Uint8Array<ArrayBuffer>): Promise<string> => {
    const hash = await sha256Hex(bytes);
    hashes.set(path, hash);
    return hash;
  };
  const hashAt = async (path: string): Promise<string | undefined> => {
    const known = hashes.get(path);
    if (known !== undefined) return known;
    // a file that can no longer be read matches nothing
    const opened = await files.open(path);
    return opened.ok ? keep(path, opened.value.bytes) : undefined;
  };
  return async (file, bytes) => {
    const candidates = earlierOfSameSize(folder, file);
    if (candidates.length === 0) return undefined;
    const own = await keep(file.path, bytes);
    for (const earlier of candidates) {
      if ((await hashAt(earlier.path)) === own) return earlier.relativePath;
    }
    return undefined;
  };
}

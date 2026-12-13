// Which earlier files of a Folder import a file is compared with, and the hash compared (#573,
// ADR-0047): only files of the same size can hold the same bytes, so no other file is read again. Pure.
import type { FolderFile } from "./add-folder.js";

/** The files before `file` in the folder's path order that have its size. */
export function earlierOfSameSize(folder: readonly FolderFile[], file: FolderFile): readonly FolderFile[] {
  return folder.slice(0, folder.indexOf(file)).filter((earlier) => earlier.size === file.size);
}

/** The SHA-256 of `bytes`, in hex. */
export async function sha256Hex(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

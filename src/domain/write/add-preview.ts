// The Preview of a Folder import (ADR-0047, #574): a folder of more than 20 ebook files first shows the
// human what it holds (counts and size per format, sub-folders, the first ten paths) and uploads
// nothing; one Confirmation starts the run. Pure.

/** One Format's share of a folder: its files and their total size in bytes. */
export interface FormatShare {
  /** The extension, lower case. */
  format: string;
  files: number;
  bytes: number;
}

/** A sub-folder directly inside the folder, with the ebook files under it at any depth. */
export interface SubFolder {
  /** Relative to the folder. */
  path: string;
  files: number;
}

/** What a folder over the limit holds, shown before anything is uploaded, with the Confirmation that starts the run. */
export interface FolderPreview {
  /** Every ebook file's size, summed. */
  bytes: number;
  formats: FormatShare[];
  subFolders: SubFolder[];
  /** The first relative paths in path order. */
  firstPaths: string[];
  confirmation: string;
  expiresAt: string;
}

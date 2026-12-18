// A byte range of one Format file, as the Reader's bytes tool asks Calibre for it chunk by chunk
// (ADR-0051, #712): the bytes, the size of the file Calibre serves and the version that file has.

/** One Format file of a Book: its Library, its book id and the Format (in any case). */
export interface FormatFile {
  libraryId: string;
  bookId: number;
  format: string;
}

/** Which bytes to read: `length` bytes from `start`, both in bytes; `start` ≥ 0, `length` ≥ 1. */
export interface ByteRange {
  start: number;
  length: number;
}

/**
 * One range of a Format file as Calibre served it. A range that runs past the end holds the bytes up
 * to the end. `totalSize` is the size of the file `/get` serves, which is not the size the Book's
 * `format_metadata` gives: Calibre writes the Book's metadata into a PDF it serves (#712, Calibre 9.20).
 */
export interface FormatRange {
  bytes: Uint8Array;
  totalSize: number;
  /**
   * The served file's version: Calibre's `ETag`, as sent. It changes when the served file does, a
   * metadata edit of the Book included (#712).
   */
  version: string;
}

/** A range that starts at or past the end of the file; `totalSize` says where the file ends. */
export interface RangePastEnd {
  code: "invalid_position";
  totalSize: number;
}

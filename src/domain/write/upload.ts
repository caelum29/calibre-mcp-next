// One file sent to the Content Server's add-book route (#33, ADR-0025), and what Calibre answers:
// the Book it added, or the Books it found with the same title and authors when duplicates are off.

/** A file as sent: its name (Calibre reads the format from the extension) and its bytes. */
export interface UploadFile {
  name: string;
  bytes: Uint8Array<ArrayBuffer>;
}

/** A Book as Calibre names it in an add-book answer. */
export interface NamedBook {
  title: string;
  authors: string[];
}

/** Calibre's answer: title and authors as it read them from the file, and the outcome. */
export type UploadAnswer =
  | (NamedBook & { added: true; bookId: number })
  /** Calibre found Books with the same title and authors, and added nothing. */
  | (NamedBook & { added: false; duplicates: NamedBook[] });

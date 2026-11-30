// What this server reads from a local file before it uploads it (#33): the embedded title and
// authors, an ISBN from the first pages, and a title made from the file name when the file has
// none. The probe is the key of the duplicate check. Pure: the reading happens behind ports.

/** Title and authors a file carries itself (a PDF's info, an EPUB's OPF); untrusted input. */
export interface EmbeddedMetadata {
  title?: string | undefined;
  authors?: string[] | undefined;
}

/** What the duplicate check and the metadata fix know of one file. */
export interface FileProbe {
  /** The embedded title, else one made from the file name. */
  title: string;
  /** The embedded authors; empty when the file names none. */
  authors: string[];
  /** A checksum-valid ISBN from the file's text, normalised. */
  isbn?: string | undefined;
}

/** The title a file name stands for: `learning-go-2nd-edition.epub` → "Learning Go 2nd Edition". */
export function titleFromFileName(fileName: string): string {
  throw new Error(`not implemented: titleFromFileName(${fileName})`);
}

/**
 * The file's own ISBN in its text: the first pages, then the last pages, then a labelled ISBN
 * anywhere. ISBNs of other books listed in ads are never it (#198).
 */
export function isbnInText(text: string): string | undefined {
  throw new Error(`not implemented: isbnInText(${text.length})`);
}

/** The probe of one file from what was read of it. */
export function probeFile(input: {
  fileName: string;
  embedded: EmbeddedMetadata;
  text?: string | undefined;
}): FileProbe {
  throw new Error(`not implemented: probeFile(${input.fileName})`);
}

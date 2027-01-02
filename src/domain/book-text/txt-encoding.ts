// How the bytes of a TXT Format are decoded (#869): the extractor reads UTF-8 and UTF-16 itself and
// leaves every other encoding to ebook-convert, which detects it.

/** The encoding to decode a TXT with, or that only a converter can read it. */
export type TxtDecoding = "utf8" | "utf-16le" | "utf-16be" | "needs-converter";

/** Which way the bytes of a TXT Format are read. */
export function txtEncoding(_bytes: Uint8Array): TxtDecoding {
  throw new Error("not implemented");
}

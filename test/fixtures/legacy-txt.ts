// TXT files in the encodings a Book can come in (#869), as bytes: UTF-8, UTF-16 and three legacy
// code pages.

/** Russian prose, long enough for its UTF-16 form to carry a fair share of NUL bytes. */
export const RUSSIAN = "Привет, мир. Маяк стоял на краю земли.\n";

/** Every byte of `RUSSIAN` in UTF-16 is below 0x80, so a strict UTF-8 decode accepts it. */
export const utf16le = (text: string): Uint8Array => new Uint8Array(Buffer.from(text, "utf16le"));

export const utf16be = (text: string): Uint8Array => new Uint8Array(Buffer.from(text, "utf16le").swap16());

export const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);

export const marked = (mark: readonly number[], body: Uint8Array): Uint8Array => new Uint8Array([...mark, ...body]);

const hex = (bytes: string): Uint8Array => new Uint8Array(Buffer.from(bytes, "hex"));

/** "Привіт, світе: ґава їсть є" in windows-1251. */
export const WINDOWS_1251 = hex("cff0e8e2b3f22c20f1e2b3f2e53a20b4e0e2e020bff1f2fc20ba");

/** "Привет, мир" in KOI8-R. */
export const KOI8_R = hex("f0d2c9d7c5d42c20cdc9d2");

/** French in ISO-8859-1. */
export const LATIN_1 = new Uint8Array(Buffer.from("Un été très chaud à la côte.", "latin1"));

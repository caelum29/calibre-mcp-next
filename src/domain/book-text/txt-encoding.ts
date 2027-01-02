// How the bytes of a TXT Format are decoded (#869): the extractor reads UTF-8 and UTF-16 itself and
// leaves every other encoding to ebook-convert, which detects it.

/** The encoding to decode a TXT with, or that only a converter can read it. */
export type TxtDecoding = "utf8" | "utf-16le" | "utf-16be" | "needs-converter";

const MARKS: readonly (readonly [readonly number[], TxtDecoding])[] = [
  [[0xef, 0xbb, 0xbf], "utf8"],
  [[0xff, 0xfe], "utf-16le"],
  [[0xfe, 0xff], "utf-16be"],
];

/** UTF-16 without a mark: a strict UTF-8 decode accepts it when it holds no byte above 0x7F. */
function unmarkedUtf16(bytes: Uint8Array): TxtDecoding | undefined {
  let nuls = 0;
  let oddNuls = 0;
  for (let at = bytes.indexOf(0); at !== -1; at = bytes.indexOf(0, at + 1)) {
    nuls += 1;
    oddNuls += at % 2;
  }
  // a stray NUL in a UTF-8 text is under 1% of its bytes
  if (nuls === 0 || nuls * 100 < bytes.length) return undefined;
  // nine in ten at one parity: every ASCII character of UTF-16 puts its NUL on the same side
  if (oddNuls * 10 >= nuls * 9) return "utf-16le";
  return (nuls - oddNuls) * 10 >= nuls * 9 ? "utf-16be" : undefined;
}

function isUtf8(bytes: Uint8Array): boolean {
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return true;
  } catch {
    return false;
  }
}

/** Which way the bytes of a TXT Format are read. */
export function txtEncoding(bytes: Uint8Array): TxtDecoding {
  const mark = MARKS.find(([start]) => start.every((byte, at) => bytes[at] === byte));
  if (mark) return mark[1];
  return unmarkedUtf16(bytes) ?? (isUtf8(bytes) ? "utf8" : "needs-converter");
}

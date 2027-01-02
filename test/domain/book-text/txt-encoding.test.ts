// How the bytes of a TXT Format are decoded (#869): a byte order mark, then the NUL bytes of
// unmarked UTF-16, then a strict UTF-8 decode; anything else is for ebook-convert.
import { describe, expect, it } from "vitest";
import { txtEncoding } from "../../../src/domain/book-text/txt-encoding.js";
import { KOI8_R, LATIN_1, marked, RUSSIAN, utf16be, utf16le, utf8, WINDOWS_1251 } from "../../fixtures/legacy-txt.js";

const ENGLISH = "The lighthouse stood at the end of the land.\n";
const LONG = ENGLISH.repeat(4);

describe("txtEncoding", () => {
  it.each([
    ["UTF-8 with a mark", marked([0xef, 0xbb, 0xbf], utf8(RUSSIAN)), "utf8"],
    ["UTF-16 LE with a mark", marked([0xff, 0xfe], utf16le(RUSSIAN)), "utf-16le"],
    ["UTF-16 BE with a mark", marked([0xfe, 0xff], utf16be(RUSSIAN)), "utf-16be"],
    ["UTF-16 LE without one, Russian", utf16le(RUSSIAN), "utf-16le"],
    ["UTF-16 BE without one, Russian", utf16be(RUSSIAN), "utf-16be"],
    ["UTF-16 LE without one, English", utf16le(ENGLISH), "utf-16le"],
    ["UTF-16 BE without one, English", utf16be(ENGLISH), "utf-16be"],
    ["plain UTF-8", utf8(RUSSIAN), "utf8"],
    ["an empty file", new Uint8Array(), "utf8"],
    ["UTF-8 with one stray NUL", utf8(`${LONG}\0${LONG}`), "utf8"],
    // one NUL in a hundred bytes is the least that shows UTF-16
    ["NULs just under 1% of the bytes", utf8(`a\0${"a".repeat(99)}`), "utf8"],
    ["NULs at 1% of the bytes", utf8(`a\0${"a".repeat(98)}`), "utf-16le"],
    // nine in ten of the NULs must stand at positions of one parity
    ["nine NULs in ten at odd positions", utf8(`${"a\0".repeat(9)}\0a`), "utf-16le"],
    ["eight NULs in ten at odd positions", utf8(`${"a\0".repeat(8)}${"\0a".repeat(2)}`), "utf8"],
    ["nine NULs in ten at even positions", utf8(`${"\0a".repeat(9)}a\0`), "utf-16be"],
    ["windows-1251", WINDOWS_1251, "needs-converter"],
    ["KOI8-R", KOI8_R, "needs-converter"],
    ["ISO-8859-1", LATIN_1, "needs-converter"],
    // 0xEF is the first byte of the UTF-8 mark: one byte of a mark is no mark
    ["windows-1251 that begins as a mark does", new Uint8Array([0xef, 0xf0, 0xe8]), "needs-converter"],
    ["UTF-8 with one bad byte", new Uint8Array([...utf8("caf"), 0xe9, 0x21]), "needs-converter"],
  ])("decides the encoding of %s", (_label, bytes, encoding) => {
    expect(txtEncoding(bytes)).toBe(encoding);
  });
});

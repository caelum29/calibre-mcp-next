// The TextExtractor over a TXT Format in each encoding (#869): UTF-8 and UTF-16 are decoded here,
// anything else goes to ebook-convert. Stand-in converters are small shell scripts (POSIX only).
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { createLocalTextExtractor } from "../../../src/adapters/converters/local-text-extractor.js";
import { marked, RUSSIAN, utf16be, utf16le, utf8, WINDOWS_1251 } from "../../fixtures/legacy-txt.js";

const root = mkdtempSync(join(tmpdir(), "extractor-txt-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

/** An ebook-convert that refuses to write over its input, as the real one would ruin the file. */
function standIn(): string {
  const path = join(root, "ebook-convert");
  writeFileSync(path, `#!/bin/sh\n[ "$1" != "$2" ] || exit 1\nprintf 'from calibre' > "$2"\n`);
  chmodSync(path, 0o755);
  return path;
}

describe.skipIf(process.platform === "win32")("createLocalTextExtractor, TXT encodings", () => {
  it.each([
    ["UTF-8 with a mark", marked([0xef, 0xbb, 0xbf], utf8(RUSSIAN))],
    ["UTF-16 LE with a mark", marked([0xff, 0xfe], utf16le(RUSSIAN))],
    ["UTF-16 BE with a mark", marked([0xfe, 0xff], utf16be(RUSSIAN))],
    ["UTF-16 LE without one", utf16le(RUSSIAN)],
    ["UTF-16 BE without one", utf16be(RUSSIAN)],
    ["plain UTF-8", utf8(RUSSIAN)],
  ])("decodes %s itself, without the mark, and starts no converter", async (_label, bytes) => {
    const extractor = createLocalTextExtractor({ converters: { ebookConvert: join(root, "must-not-run") } });
    expect(await extractor.extract({ format: "txt", bytes })).toEqual({
      ok: true,
      value: { text: RUSSIAN, converter: "raw" },
    });
  });

  it("sends a windows-1251 TXT to ebook-convert", async () => {
    const extractor = createLocalTextExtractor({ converters: { ebookConvert: standIn() } });
    expect(await extractor.extract({ format: "TXT", bytes: WINDOWS_1251 })).toEqual({
      ok: true,
      value: { text: "from calibre", converter: "ebook-convert" },
    });
  });

  it("names ebook-convert when a windows-1251 TXT cannot be converted", async () => {
    const extractor = createLocalTextExtractor({ converters: {} });
    expect(await extractor.extract({ format: "txt", bytes: WINDOWS_1251 })).toEqual({
      ok: false,
      error: { code: "converter_missing", retryable: false, format: "txt", converter: "ebook-convert" },
    });
  });
});

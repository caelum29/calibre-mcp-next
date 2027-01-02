// What the ContentServer port promises of Book files: the cover thumbnail, a Book's Data files and a Format file
// (ADR-0046). Run by the main ContentServer contract.
import { describe, expect, it } from "vitest";
import type { ContentServer } from "../../src/app/ports/content-server.js";
import type { ByteRange } from "../../src/domain/book/format-range.js";
import type { CalibreState } from "./content-server.contract.js";

/** The bytes of Book 10's PDF as `/get` serves it, its metadata written in (#712, Calibre 9.20.0). */
const PDF_SIZE = 1_979_583;
/** The same after a tag was set on Book 10 (#712): Calibre wrote the new metadata into the file. */
const EDITED_PDF_SIZE = 1_979_431;

/** Book 12's Data file in the Test library (#177), 111 bytes. */
const ERRATA =
  "Errata for Discrete Mathematics: An Open Introduction, kept as a Calibre data file for calibre-mcp-next tests.\n";

const ascii = (bytes: Uint8Array): string => new TextDecoder("latin1").decode(bytes);

/** A byte range of Book 10's PDF, the one Format the Test library's Book 10 has. */
async function rangeOf(server: Promise<ContentServer>, range: ByteRange) {
  return (await server).formatRange({ libraryId: "test-library", bookId: 10, format: "pdf" }, range);
}

/** The Book files cases of the ContentServer contract. */
export function describeBookFilesContract(makeServer: (state?: CalibreState) => Promise<ContentServer>): void {
  it("gives a Book's cover thumbnail as a JPEG (#24)", async () => {
    const result = await (await makeServer()).coverThumbnail("test-library", 8);
    expect(result.ok && result.value?.mimeType).toBe("image/jpeg");
    expect(result.ok && [...(result.value?.bytes.subarray(0, 3) ?? [])]).toEqual([0xff, 0xd8, 0xff]);
  });

  // #493 recording: `/get/cover` gives the file Calibre stores, where the thumbnail is 268x356
  it("gives a Book's cover whole, as Calibre stores it, for a Book merge (#493)", async () => {
    const result = await (await makeServer()).cover("test-library", 21);
    expect(result.ok && result.value.mimeType).toBe("image/jpeg");
    expect(result.ok && [...result.value.bytes.subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff]);
    expect(result.ok && result.value.bytes.length).toBe(38_519);
  });

  // #183: `/interface-data/book-metadata` needs no write access, as #177 recorded on Calibre 9.20
  it("lists a Book's Data files by name and size, where Calibre refuses writes too", async () => {
    const errata = { ok: true, value: [{ name: "errata.txt", size: 111 }] };
    expect(await (await makeServer()).dataFiles("test-library", 12)).toEqual(errata);
    expect(await (await makeServer("refused")).dataFiles("test-library", 12)).toEqual(errata);
  });

  it("lists no Data file for a Book without any", async () => {
    expect(await (await makeServer()).dataFiles("test-library", 8)).toEqual({ ok: true, value: [] });
  });

  // #489 recordings: `/data-files/get` is a GET, so it needs no write access
  it("gives the bytes of a Book's Data file, where Calibre refuses writes too", async () => {
    const texts = await Promise.all(
      [undefined, "refused" as const].map(async (state) => {
        const result = await (await makeServer(state)).dataFile("test-library", 12, "errata.txt");
        return result.ok ? new TextDecoder().decode(result.value) : result;
      }),
    );
    expect(texts).toEqual([ERRATA, ERRATA]);
  });

  it("is a 404 bad_response for a Data file the Book does not have", async () => {
    expect(await (await makeServer()).dataFile("test-library", 12, "nope.txt")).toMatchObject({
      ok: false,
      error: { code: "bad_response", status: 404 },
    });
  });

  describe("a Format whose file is gone from the disk (#960)", () => {
    const epub8 = { libraryId: "test-library", bookId: 8, format: "EPUB" };
    const gone = { ok: false, error: { code: "format_file_missing", retryable: false, bookId: 8, format: "EPUB" } };

    it("fails a download as format_file_missing, naming the Book and the Format", async () => {
      const server = await makeServer("file-gone");
      expect(await server.formatFile(epub8, { endsAt: undefined })).toMatchObject(gone);
    });

    it("fails a byte range the same way", async () => {
      expect(await (await makeServer("file-gone")).formatRange(epub8, { start: 0, length: 1024 })).toMatchObject(gone);
    });
  });

  describe("formatFile, cancelled (#959)", () => {
    const pdf10 = { libraryId: "test-library", bookId: 10, format: "pdf" };
    const aborted = { ok: false, error: { code: "conversion_aborted", retryable: true, format: "pdf" } };

    it("gives conversion_aborted for a call cancelled before its download", async () => {
      const server = await makeServer();
      expect(await server.formatFile(pdf10, { endsAt: undefined, signal: AbortSignal.abort() })).toEqual(aborted);
    });

    it("gives conversion_aborted for a call cancelled during its download", async () => {
      const server = await makeServer();
      const call = new AbortController();
      const download = server.formatFile(pdf10, { endsAt: undefined, signal: call.signal });
      call.abort();
      expect(await download).toEqual(aborted);
    });
  });

  describe("formatRange (#712)", () => {
    it("gives the first bytes of a PDF Format, the size of the file served and its version", async () => {
      const result = await rangeOf(makeServer(), { start: 0, length: 1024 });
      expect(result.ok && result.value.bytes.length).toBe(1024);
      expect(result.ok && ascii(result.value.bytes.subarray(0, 8))).toBe("%PDF-1.4");
      expect(result.ok && result.value.totalSize).toBe(PDF_SIZE);
      expect(result.ok && result.value.version).toMatch(/\S/);
    });

    it("gives exactly the bytes of the range asked for", async () => {
      const first = await rangeOf(makeServer(), { start: 0, length: 1024 });
      const inside = await rangeOf(makeServer(), { start: 512, length: 512 });
      expect(inside.ok && [...inside.value.bytes]).toEqual(first.ok && [...first.value.bytes.subarray(512)]);
    });

    it("gives a range from the middle of the file", async () => {
      const result = await rangeOf(makeServer(), { start: 1_000_000, length: 1024 });
      expect(result.ok && [result.value.bytes.length, result.value.totalSize]).toEqual([1024, PDF_SIZE]);
    });

    it("gives the last bytes of the file, the PDF's end marker last", async () => {
      const result = await rangeOf(makeServer(), { start: PDF_SIZE - 1024, length: 1024 });
      expect(result.ok && result.value.bytes.length).toBe(1024);
      expect(result.ok && ascii(result.value.bytes.subarray(-6))).toBe("%%EOF\n");
    });

    it("cuts a range that runs past the end of the file at the end", async () => {
      const last = await rangeOf(makeServer(), { start: PDF_SIZE - 1024, length: 1024 });
      const cut = await rangeOf(makeServer(), { start: 1_979_000, length: 1024 });
      expect(cut.ok && cut.value.bytes.length).toBe(583);
      expect(cut.ok && [...cut.value.bytes]).toEqual(last.ok && [...last.value.bytes.subarray(441)]);
    });

    it("fails a range that starts at the end of the file as invalid_position, with the file's size", async () => {
      const result = await rangeOf(makeServer(), { start: PDF_SIZE, length: 1024 });
      expect(result).toEqual({ ok: false, error: { code: "invalid_position", totalSize: PDF_SIZE } });
    });

    it("fails a range that starts far past the end of the file the same way", async () => {
      const result = await rangeOf(makeServer(), { start: 5_000_000, length: 1024 });
      expect(result).toEqual({ ok: false, error: { code: "invalid_position", totalSize: PDF_SIZE } });
    });

    it("gives every range of an unchanged file the same version", async () => {
      const first = await rangeOf(makeServer(), { start: 0, length: 1024 });
      const last = await rangeOf(makeServer(), { start: PDF_SIZE - 1024, length: 1024 });
      expect(last.ok && last.value.version).toBe(first.ok && first.value.version);
    });

    it("gives another version and size once the Book's metadata changed, as Calibre rewrites the file it serves", async () => {
      const before = await rangeOf(makeServer(), { start: 0, length: 1024 });
      const after = await rangeOf(makeServer("book-10-edited"), { start: 0, length: 1024 });
      expect(after.ok && after.value.totalSize).toBe(EDITED_PDF_SIZE);
      expect(after.ok && after.value.version).not.toBe(before.ok && before.value.version);
    });
  });
}

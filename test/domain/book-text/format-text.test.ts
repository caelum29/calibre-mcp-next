// The steps every read of a Book's text shares (#962, ADR-0063): one Format from its download to its raw text, with
// the reads handed in, and which step's failure comes back.
import { describe, expect, it } from "vitest";
import { readFormatText, type FormatTextReads } from "../../../src/domain/book-text/format-text.js";
import { err, ok } from "../../../src/domain/kernel/result.js";

interface Raw {
  text: string;
  converter: string;
}

const bytes = new Uint8Array([1, 2, 3]);
const PAGE = "It is a truth universally acknowledged. ".repeat(10);

/** Reads that give `text`, unless a test hands in its own, and what each was asked for. */
function reads(text: string, over: Partial<FormatTextReads<Raw>> = {}) {
  const asked: unknown[] = [];
  const { download = () => Promise.resolve(ok(bytes)), extract = () => Promise.resolve(ok({ text, converter: "x" })) } =
    over;
  const handed: FormatTextReads<Raw> = {
    download: (format) => {
      asked.push(format);
      return download(format);
    },
    extract: (file) => {
      asked.push(file);
      return extract(file);
    },
  };
  return { asked, handed };
}

describe("readFormatText", () => {
  it("extracts the file it downloaded, and gives that file with all the extraction said", async () => {
    const { asked, handed } = reads(PAGE);
    expect(await readFormatText("pdf", handed)).toEqual({
      ok: true,
      value: { file: { format: "pdf", bytes }, raw: { text: PAGE, converter: "x" } },
    });
    expect(asked).toEqual(["pdf", { format: "pdf", bytes }]);
  });

  it("gives the failure of the download and extracts nothing", async () => {
    const gone = { code: "unreachable", retryable: true, url: "http://localhost:8080" } as const;
    const { asked, handed } = reads(PAGE, { download: () => Promise.resolve(err(gone)) });
    expect(await readFormatText("epub", handed)).toEqual({ ok: false, error: gone });
    expect(asked).toEqual(["epub"]);
  });

  it("gives the failure of the extraction", async () => {
    const locked = { code: "file_encrypted", retryable: false, format: "epub" } as const;
    const { handed } = reads(PAGE, { extract: () => Promise.resolve(err(locked)) });
    expect(await readFormatText("epub", handed)).toEqual({ ok: false, error: locked });
  });

  it.each([
    ["pdf", "Cover title", "likely a scanned/image PDF (Calibre has no OCR)"],
    ["txt", " \n", "the TXT file is empty or holds no readable text"],
  ])("gives no_text_layer, worded for the Format, for a %s that holds %j", async (format, text, reason) => {
    expect(await readFormatText(format, reads(text).handed)).toEqual({
      ok: false,
      error: { code: "no_text_layer", retryable: false, format, reason },
    });
  });
});

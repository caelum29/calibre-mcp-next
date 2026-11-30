// The local converter adapter with a bound (#233): the add path's ISBN scan reads a PDF's first and
// last pages through pdftotext instead of the whole file, within its own time budget. The page
// tests run the real pdftotext and are skipped, with what they need in their name, without poppler.
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { createLocalTextExtractor, findConverters } from "../../../src/adapters/converters/local-text-extractor.js";
import { buildPdf } from "../../fixtures/books/pdf.js";

const converters = findConverters(process.env);
const root = mkdtempSync(join(tmpdir(), "extractor-bound-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

/** The add path's bound as the ticket states it: the first 20 and the last 10 pages, 30 s. */
const bound = { pages: { first: 20, last: 10 }, timeoutMs: 30_000 };

/** A PDF of `count` pages, each one line that names its page number. */
async function pdfOf(count: number) {
  const pages = Array.from({ length: count }, (_, i) => ({ lines: [`Marker page ${i + 1} here`] }));
  return { format: "pdf", bytes: await buildPdf({ pages }) };
}

/** The page numbers the text holds, in order, one per `\f`-separated page. */
function pagesIn(text: string): number[] {
  return text
    .split("\f")
    .filter((page) => page.trim() !== "")
    .map((page) => Number(/Marker page (\d+) here/.exec(page)?.[1]));
}

const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

describe.skipIf(converters.pdftotext === undefined)("a bounded PDF through pdftotext (needs poppler)", () => {
  it("gives the first 20 and the last 10 pages of a 35-page PDF, front before back", async () => {
    const extracted = await createLocalTextExtractor({ converters }).extract(await pdfOf(35), undefined, bound);
    expect(extracted.ok && { pages: pagesIn(extracted.value.text), converter: extracted.value.converter }).toEqual({
      pages: [...range(1, 20), ...range(26, 35)],
      converter: "pdftotext",
    });
  }, 30_000);

  it("gives each page of a 25-page PDF once", async () => {
    const extracted = await createLocalTextExtractor({ converters }).extract(await pdfOf(25), undefined, bound);
    expect(extracted.ok && pagesIn(extracted.value.text)).toEqual(range(1, 25));
  }, 30_000);

  it("leaves out the one middle page of a 31-page PDF, the first PDF past the bound", async () => {
    const extracted = await createLocalTextExtractor({ converters }).extract(await pdfOf(31), undefined, bound);
    expect(extracted.ok && pagesIn(extracted.value.text)).toEqual([...range(1, 20), ...range(22, 31)]);
  }, 30_000);

  it("converts the whole PDF when the call gives no bound, as the Read Slice does", async () => {
    const extracted = await createLocalTextExtractor({ converters }).extract(await pdfOf(35));
    expect(extracted.ok && pagesIn(extracted.value.text)).toEqual(range(1, 35));
  }, 30_000);
});

describe.skipIf(process.platform === "win32")("a bounded extraction's time budget", () => {
  it("stops the conversion at the bound's budget, not the adapter's own limit", async () => {
    const pdftotext = join(root, "pdftotext");
    writeFileSync(pdftotext, "#!/bin/sh\nsleep 5\n");
    chmodSync(pdftotext, 0o755);
    const extractor = createLocalTextExtractor({ converters: { pdftotext }, timeoutMs: 60_000 });
    const result = await extractor.extract(await pdfOf(1), undefined, { pages: bound.pages, timeoutMs: 100 });
    expect(result).toEqual({
      ok: false,
      error: { code: "conversion_timeout", retryable: true, format: "pdf", seconds: 0.1 },
    });
  });
});

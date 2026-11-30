// The local converter adapter with a bound (#233): the add path's ISBN scan reads a PDF's first and
// last pages through pdftotext instead of the whole file, within its own time budget. The page
// tests run the real pdftotext and are skipped, with what they need in their name, without poppler.
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { existsSync } from "node:fs";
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

/** An executable shell script at `<root>/<name>`; returns its path. */
function script(name: string, body: string): string {
  const path = join(root, name);
  writeFileSync(path, `#!/bin/sh\n${body}\n`);
  chmodSync(path, 0o755);
  return path;
}

// A stand-in pdftotext that writes the page range it was asked for as the page's text.
const RANGE_PDFTOTEXT = String.raw`f=all; l=all
while [ $# -gt 2 ]; do case "$1" in -f) f=$2; shift;; -l) l=$2; shift;; esac; shift; done
printf 'pages %s-%s\f' "$f" "$l" > "$2"`;

/** A stand-in pdfinfo that prints `report` and exits with `code`. */
const pdfinfoPrinting = (name: string, report: string, code = 0) =>
  script(name, `printf '%s\\n' '${report}'\nexit ${code}`);

describe.skipIf(process.platform === "win32")("a bounded PDF's page count (stand-in poppler)", () => {
  const pdf = { format: "pdf", bytes: new TextEncoder().encode("%PDF") };
  const pdftotext = script("range-pdftotext", RANGE_PDFTOTEXT);
  const bounded = (pdfinfo: string | undefined) =>
    createLocalTextExtractor({ converters: { pdftotext, pdfinfo } }).extract(pdf, undefined, bound);

  it("converts the two page ranges pdfinfo's count gives, front before back", async () => {
    const pdfinfo = pdfinfoPrinting("pdfinfo-40", "Title:          Pages: 99\nPages:          40");
    expect(await bounded(pdfinfo)).toEqual({
      ok: true,
      value: { text: "pages 1-20\fpages 31-40\f", converter: "pdftotext" },
    });
  });

  it.each([
    ["no pdfinfo is installed", undefined],
    ["the PDF has exactly the bound's 30 pages", pdfinfoPrinting("pdfinfo-30", "Pages:          30")],
    ["pdfinfo fails", pdfinfoPrinting("pdfinfo-fails", "Pages:          40", 1)],
    ["pdfinfo reports no page count", pdfinfoPrinting("pdfinfo-no-pages", "Title:          Dune")],
  ])("converts the whole PDF when %s", async (_, pdfinfo) => {
    expect(await bounded(pdfinfo)).toEqual({ ok: true, value: { text: "pages all-all\f", converter: "pdftotext" } });
  });

  it("stops at the budget while pdfinfo still counts, before pdftotext runs", async () => {
    const pdfinfo = script("slow-pdfinfo", "sleep 5");
    const extractor = createLocalTextExtractor({ converters: { pdftotext, pdfinfo } });
    expect(await extractor.extract(pdf, undefined, { pages: bound.pages, timeoutMs: 100 })).toEqual({
      ok: false,
      error: { code: "conversion_timeout", retryable: true, format: "pdf", seconds: 0.1 },
    });
  });

  it("stops when the call is cancelled while pdfinfo counts", async () => {
    const pdfinfo = pdfinfoPrinting("pdfinfo-cancelled", "Pages:          40");
    const extractor = createLocalTextExtractor({ converters: { pdftotext, pdfinfo } });
    const result = await extractor.extract(pdf, AbortSignal.abort(), bound);
    expect(result).toMatchObject({ ok: false, error: { code: "conversion_aborted" } });
  });

  it("fails with the back range when only that range cannot be converted", async () => {
    const failsPastFront = script("fails-past-front", `case "$4" in 1) ${RANGE_PDFTOTEXT} ;; *) exit 1 ;; esac`);
    const pdfinfo = pdfinfoPrinting("pdfinfo-40b", "Pages:          40");
    const extractor = createLocalTextExtractor({ converters: { pdftotext: failsPastFront, pdfinfo } });
    expect(await extractor.extract(pdf, undefined, bound)).toMatchObject({
      ok: false,
      error: { code: "file_corrupted" },
    });
  });
});

// The CI race of #258: a converter's timer can fire before the clock the budget reads reaches the
// deadline. A frozen budget clock is that race at its widest: the budget never looks spent.
describe.skipIf(process.platform === "win32")("a bounded extraction whose pdfinfo the budget stopped", () => {
  it("ends with the budget's timeout and starts no pdftotext, whatever the budget's clock says", async () => {
    const marker = join(root, "pdftotext-ran");
    const pdftotext = script("marking-pdftotext", `printf '' > '${marker}'\n${RANGE_PDFTOTEXT}`);
    const pdfinfo = script("slow-pdfinfo-frozen", "sleep 5");
    const extractor = createLocalTextExtractor({ converters: { pdftotext, pdfinfo }, now: () => 0 });
    const pdf = { format: "pdf", bytes: new TextEncoder().encode("%PDF") };
    const result = await extractor.extract(pdf, undefined, { pages: bound.pages, timeoutMs: 500 });
    expect({ result, pdftotextRan: existsSync(marker) }).toEqual({
      result: { ok: false, error: { code: "conversion_timeout", retryable: true, format: "pdf", seconds: 0.5 } },
      pdftotextRan: false,
    });
  });
});

// The OutlineSources adapter (#22) on synthetic books: an EPUB's table of contents (nav or NCX)
// read from the zip in process and anchored in its Book text, and a PDF's outline through poppler's
// pdftohtml when it is installed. Best effort: a broken file gives no outline source.
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { findBinary } from "../../../src/adapters/converters/find-binary.js";
import { createLocalOutlineSources } from "../../../src/adapters/converters/local-outline-sources.js";
import { buildEpub, type EpubOptions } from "../../fixtures/books/epub.js";
import { buildPdf } from "../../fixtures/books/pdf.js";
import { truncateHalf } from "../../fixtures/books/bytes.js";
import { chapters } from "../../fixtures/books/text.js";
import { unzip } from "../../fixtures/books/zip.js";

const PDFTOHTML = findBinary(process.env, "pdftohtml");
const bin = mkdtempSync(join(tmpdir(), "outline-bin-"));
afterAll(() => rmSync(bin, { recursive: true, force: true }));

describe("findBinary", () => {
  it("finds an executable on PATH, and nothing for a name that is not there", () => {
    const path = join(bin, "pdftohtml");
    writeFileSync(path, "#!/bin/sh\n");
    chmodSync(path, 0o755);
    expect([findBinary({ PATH: bin }, "pdftohtml"), findBinary({ PATH: bin }, "nosuchtool")]).toEqual([
      path,
      undefined,
    ]);
  });
});

/** The Book text ebook-convert gives for the default chapters, as Markdown. */
function epubText(id: string): string {
  return chapters(id)
    .map((c) => `# ${c.title}\n\n${c.paragraphs.join("\n\n")}\n\n`)
    .join("");
}

async function readEpub(id: string, options: EpubOptions = {}) {
  const sources = createLocalOutlineSources({ pdftohtml: undefined });
  const bytes = new Uint8Array(buildEpub({ id, ...options }));
  return sources.read({ format: "epub", bytes }, epubText(id));
}

describe("EPUB table of contents", () => {
  it.each(["nav", "ncx"] as const)("reads the %s and anchors every chapter in the Book text", async (toc) => {
    const id = `toc-${toc}`;
    const { epubToc } = await readEpub(id, { toc });
    const text = epubText(id);
    expect(epubToc?.entries.map((e) => e.title)).toEqual(["Chapter 1", "Chapter 2", "Chapter 3"]);
    expect(epubToc?.anchors.map((a) => a.start)).toEqual(
      ["# Chapter 1", "# Chapter 2", "# Chapter 3"].map((h) => text.indexOf(h)),
    );
  });

  it("gives no outline source for an EPUB without a table of contents", async () => {
    expect(await readEpub("no-toc", { toc: "none" })).toEqual({});
  });

  it("gives no outline source for a zip cut short", async () => {
    const sources = createLocalOutlineSources({ pdftohtml: undefined });
    const bytes = new Uint8Array(truncateHalf(buildEpub({ id: "cut" })));
    expect(await sources.read({ format: "epub", bytes }, epubText("cut"))).toEqual({});
  });
});

describe("PDF outline", () => {
  it("gives no outline source when pdftohtml is not installed", async () => {
    const sources = createLocalOutlineSources({ pdftohtml: undefined });
    const bytes = new Uint8Array(await buildPdf({ outline: [{ title: "One", page: 1 }] }));
    expect(await sources.read({ format: "pdf", bytes }, "One")).toEqual({});
  });

  describe.skipIf(PDFTOHTML === undefined)("through pdftohtml (needs poppler)", () => {
    it("reads the bookmarks with their pages, Cyrillic included", async () => {
      const sources = createLocalOutlineSources({ pdftohtml: PDFTOHTML });
      const bytes = new Uint8Array(
        await buildPdf({
          pages: [{ lines: ["Cover"] }, { lines: ["Chapter One"] }, { lines: ["Глава Два"] }],
          outline: [
            { title: "Chapter One", page: 2 },
            { title: "Глава Два", page: 3 },
          ],
        }),
      );
      expect(await sources.read({ format: "pdf", bytes }, "")).toEqual({
        outline: [
          { title: "Chapter One", page: 2, level: 1 },
          { title: "Глава Два", page: 3, level: 1 },
        ],
      });
    });

    it("gives no outline source for a PDF without bookmarks", async () => {
      const sources = createLocalOutlineSources({ pdftohtml: PDFTOHTML });
      expect(await sources.read({ format: "pdf", bytes: new Uint8Array(await buildPdf()) }, "")).toEqual({});
    });
  });
});

/** The chapter documents of a default EPUB, by zip name, with their inflated bytes. */
const chapterDocs = (id: string) =>
  unzip(buildEpub({ id, toc: "nav" })).filter((e) => /^OEBPS\/.*ch.*\.xhtml$/.test(e.name));

describe("EPUB spine budget", () => {
  it("anchors only the spine documents that fit the budget, counted in inflated bytes", async () => {
    const [first, second] = chapterDocs("budget");
    const budget = (first?.data.length ?? 0) + (second?.data.length ?? 0) - 1;
    const sources = createLocalOutlineSources({ pdftohtml: undefined, spineBudgetBytes: budget });
    const bytes = new Uint8Array(buildEpub({ id: "budget", toc: "nav" }));
    const { epubToc } = await sources.read({ format: "epub", bytes }, epubText("budget"));
    expect(epubToc?.anchors.map((a) => a.href)).toEqual([first?.name]);
  });
});

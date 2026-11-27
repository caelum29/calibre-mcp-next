// The OutlineSourceReader adapter (#22) on synthetic books: an EPUB's table of contents (nav or NCX)
// read from the zip in process and anchored in its Book text, and a PDF's outline through poppler's
// pdftohtml when it is installed. Best effort: a broken file gives no outline source.
import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { findBinary } from "../../../src/adapters/converters/find-binary.js";
import { createLocalOutlineSourceReader } from "../../../src/adapters/converters/local-outline-source-reader.js";
import type { OutlineSourceReader } from "../../../src/app/ports/converters.js";
import { ok } from "../../../src/domain/kernel/result.js";
import type { OutlineSources } from "../../../src/domain/outline/outline-sources.js";
import { buildEpub, type EpubOptions } from "../../fixtures/books/epub.js";
import { buildPdf } from "../../fixtures/books/pdf.js";
import { truncateHalf } from "../../fixtures/books/bytes.js";
import { chapters } from "../../fixtures/books/text.js";
import { unzip } from "../../fixtures/books/zip.js";

const PDFTOHTML = findBinary(process.env, "pdftohtml");
const bin = mkdtempSync(join(tmpdir(), "outline-bin-"));
afterAll(() => rmSync(bin, { recursive: true, force: true }));
afterEach(() => vi.unstubAllEnvs());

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

/** The Outline sources of a read that must succeed: only a stopped run fails (#151). */
async function sourcesOf(read: ReturnType<OutlineSourceReader["read"]>): Promise<OutlineSources> {
  const result = await read;
  if (!result.ok) throw new Error(`the read failed: ${result.error.code}`);
  return result.value;
}

async function readEpub(id: string, options: EpubOptions = {}) {
  const sources = createLocalOutlineSourceReader({ pdftohtml: undefined });
  const bytes = new Uint8Array(buildEpub({ id, ...options }));
  return sourcesOf(sources.read({ format: "epub", bytes }, epubText(id)));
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
    const sources = createLocalOutlineSourceReader({ pdftohtml: undefined });
    const bytes = new Uint8Array(truncateHalf(buildEpub({ id: "cut" })));
    expect(await sourcesOf(sources.read({ format: "epub", bytes }, epubText("cut")))).toEqual({});
  });
});

describe("PDF outline", () => {
  it("gives no outline source instead of throwing when it cannot write the PDF to a temp directory", async () => {
    // a temp directory that does not exist: mkdtemp fails before pdftohtml would run
    vi.stubEnv("TMPDIR", join(bin, "no-such-dir"));
    const sources = createLocalOutlineSourceReader({ pdftohtml: join(bin, "pdftohtml") });
    const bytes = new Uint8Array(await buildPdf({ outline: [{ title: "One", page: 1 }] }));
    expect(await sourcesOf(sources.read({ format: "pdf", bytes }, "One"))).toEqual({});
  });

  it("never runs pdftohtml on a Format other than PDF", async () => {
    // a pdftohtml that leaves a mark when it runs
    const marker = join(bin, "ran");
    const stub = join(bin, "marking-pdftohtml");
    writeFileSync(stub, `#!/bin/sh\ntouch "${marker}"\n`);
    chmodSync(stub, 0o755);
    const sources = createLocalOutlineSourceReader({ pdftohtml: stub });
    const result = await sources.read({ format: "mobi", bytes: new Uint8Array(await buildPdf()) }, "");
    expect([result, existsSync(marker)]).toEqual([ok({}), false]);
  });

  it.skipIf(process.platform === "win32")(
    "gives no outline source when pdftohtml times out, even after writing a full outline (ADR-0023)",
    async () => {
      // writes a valid outline to <base>.xml, then hangs past the time limit
      const stub = join(bin, "hanging-pdftohtml");
      const xml = '<pdf2xml><outline><item page="1">One</item></outline></pdf2xml>';
      writeFileSync(stub, `#!/bin/sh\nfor last; do :; done\nprintf '%s' '${xml}' > "$last.xml"\nexec sleep 30\n`);
      chmodSync(stub, 0o755);
      const sources = createLocalOutlineSourceReader({ pdftohtml: stub, timeoutMs: 300 });
      const bytes = new Uint8Array(await buildPdf({ outline: [{ title: "One", page: 1 }] }));
      expect(await sources.read({ format: "pdf", bytes }, "One")).toEqual(ok({}));
    },
  );

  it("gives no outline source when pdftohtml is not installed", async () => {
    const sources = createLocalOutlineSourceReader({ pdftohtml: undefined });
    const bytes = new Uint8Array(await buildPdf({ outline: [{ title: "One", page: 1 }] }));
    expect(await sourcesOf(sources.read({ format: "pdf", bytes }, "One"))).toEqual({});
  });

  describe.skipIf(PDFTOHTML === undefined)("through pdftohtml (needs poppler)", () => {
    it("reads the bookmarks with their pages, Cyrillic included", async () => {
      const sources = createLocalOutlineSourceReader({ pdftohtml: PDFTOHTML });
      const bytes = new Uint8Array(
        await buildPdf({
          pages: [{ lines: ["Cover"] }, { lines: ["Chapter One"] }, { lines: ["Глава Два"] }],
          outline: [
            { title: "Chapter One", page: 2 },
            { title: "Глава Два", page: 3 },
          ],
        }),
      );
      expect(await sourcesOf(sources.read({ format: "pdf", bytes }, ""))).toEqual({
        pdfOutline: [
          { title: "Chapter One", page: 2, level: 1 },
          { title: "Глава Два", page: 3, level: 1 },
        ],
      });
    });

    it("gives no outline source for a PDF without bookmarks", async () => {
      const sources = createLocalOutlineSourceReader({ pdftohtml: PDFTOHTML });
      expect(await sourcesOf(sources.read({ format: "pdf", bytes: new Uint8Array(await buildPdf()) }, ""))).toEqual({});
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
    const sources = createLocalOutlineSourceReader({ pdftohtml: undefined, spineBudgetBytes: budget });
    const bytes = new Uint8Array(buildEpub({ id: "budget", toc: "nav" }));
    const { epubToc } = await sourcesOf(sources.read({ format: "epub", bytes }, epubText("budget")));
    expect(epubToc?.anchors.map((a) => a.href)).toEqual([first?.name]);
  });
});

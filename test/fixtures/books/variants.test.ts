// Tests of the synthetic book catalog itself: every row builds, builds the same bytes twice, and
// behaves as its `kind` says when the real converters read it. The converter tests run only where
// the binary is there (pdftotext) or where asked for (ebook-convert is slow): a skipped block names
// what it needs.
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { unzip } from "./zip.js";
import { BOOK_VARIANTS, EPUB_VARIANTS, PDF_VARIANTS, type BookVariant } from "./variants.js";

function which(name: string, extra: string[] = []): string | undefined {
  const candidates = [...(process.env.PATH ?? "").split(":").map((dir) => join(dir, name)), ...extra];
  return candidates.find((path) => existsSync(path));
}

const PDFTOTEXT = which("pdftotext");
const EBOOK_CONVERT = which("ebook-convert", ["/Applications/calibre.app/Contents/MacOS/ebook-convert"]);

/** Runs `argv` with the book's bytes in a temp dir; returns the text it wrote, or undefined on failure. */
function convert(binary: string, variant: BookVariant, bytes: Buffer): string | undefined {
  const dir = mkdtempSync(join(tmpdir(), "synthetic-book-"));
  try {
    const input = join(dir, `book.${variant.format}`);
    const output = join(dir, "out.txt");
    writeFileSync(input, bytes);
    execFileSync(binary, [input, output], { stdio: "ignore", timeout: 120_000 });
    return readFileSync(output, "utf8");
  } catch {
    return undefined;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("book variants", () => {
  it("has a unique id on every row, and the id starts with the format", () => {
    const ids = BOOK_VARIANTS.map((v) => v.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(BOOK_VARIANTS.every((v) => v.id.startsWith(`${v.format}-`))).toBe(true);
  });

  it("covers every kind in both formats", () => {
    for (const set of [PDF_VARIANTS, EPUB_VARIANTS]) {
      expect(new Set(set.map((v) => v.kind))).toEqual(new Set(["clean", "recovered", "broken"]));
    }
  });

  it("says in words what each row expects", () => {
    expect(BOOK_VARIANTS.filter((v) => v.expect.trim() === "")).toEqual([]);
  });

  it("names the ErrorCode of every broken row, and only of broken rows", () => {
    const wrong = BOOK_VARIANTS.filter((v) => (v.kind === "broken") !== (v.code !== undefined)).map((v) => v.id);
    expect(wrong).toEqual([]);
  });

  describe.each(BOOK_VARIANTS)("$id", (variant) => {
    it.skipIf(!variant.deterministic)("builds the same bytes twice", async () => {
      expect((await variant.build()).equals(await variant.build())).toBe(true);
    });
  });
});

const entriesOf = async (id: string) => unzip(await EPUB_VARIANTS.find((v) => v.id === id)!.build());

describe("EPUB structure", () => {
  it("a clean EPUB has a stored mimetype as its first entry", async () => {
    const [first] = await entriesOf("epub-both");
    expect([first?.name, first?.method, first?.data.toString()]).toEqual(["mimetype", 0, "application/epub+zip"]);
  });

  it("the mimetype-last variant puts mimetype at the end", async () => {
    const names = (await entriesOf("epub-mimetype-last")).map((e) => e.name);
    expect(names.at(-1)).toBe("mimetype");
  });

  it("Cyrillic chapter names are raw in the zip and percent-encoded in the OPF", async () => {
    const entries = await entriesOf("epub-cyr-names");
    const opf = entries.find((e) => e.name === "OEBPS/content.opf")!.data.toString();
    expect(entries.map((e) => e.name)).toContain("OEBPS/Глава 1.xhtml");
    expect(opf).toContain(encodeURIComponent("Глава 1.xhtml"));
  });

  it("the figures variant lists its images in the manifest and carries them", async () => {
    const entries = await entriesOf("epub-figures");
    expect(entries.map((e) => e.name)).toContain("OEBPS/images/fig1.png");
    expect(entries.find((e) => e.name === "OEBPS/content.opf")!.data.toString()).toContain("images/fig1.png");
  });
});

describe.skipIf(PDFTOTEXT === undefined)("PDF variants through pdftotext (needs poppler)", () => {
  describe.each(PDF_VARIANTS)("$id ($kind)", (variant) => {
    it("gives text, or nothing, as its kind says", async () => {
      const text = convert(PDFTOTEXT!, variant, await variant.build());
      if (variant.kind === "broken") {
        expect(text?.trim() ?? "").toBe("");
      } else {
        for (const marker of variant.markers) {
          expect(text).toContain(marker);
        }
      }
    });
  });
});

describe.skipIf(EBOOK_CONVERT === undefined || process.env.RUN_CALIBRE_TESTS === undefined)(
  "EPUB variants through ebook-convert (needs Calibre; set RUN_CALIBRE_TESTS=1)",
  () => {
    describe.each(EPUB_VARIANTS)("$id ($kind)", (variant) => {
      it("gives text, or nothing, as its kind says", async () => {
        const text = convert(EBOOK_CONVERT!, variant, await variant.build());
        if (variant.kind === "broken") {
          expect(text?.trim() ?? "").toBe("");
        } else {
          for (const marker of variant.markers) {
            expect(text).toContain(marker);
          }
        }
      }, 120_000);
    });
  },
);

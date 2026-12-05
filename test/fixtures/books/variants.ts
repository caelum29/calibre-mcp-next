// The catalog of synthetic books: one row per variant, clean or broken. Tests of the text
// extractor loop over it with `describe.each`; the dump script writes it to disk for checks by hand.
// `expect` says in words what a reader should do; `code` is the ErrorCode extraction gives a broken row.
import type { ErrorCode } from "../../../src/domain/kernel/error-codes.js";
import { truncateHalf, junkBeforeHeader, wrongStartxref } from "./bytes.js";
import {
  bareText,
  buildEpub,
  containerToMissingOpf,
  controlCharacters,
  mimetypeLast,
  sloppyMarkup,
  unclosedParagraphs,
  withEncryption,
  withoutContainer,
  withoutMimetype,
  type EpubOptions,
} from "./epub.js";
import { buildPdf, type PdfOptions } from "./pdf.js";
import { cyrillicChapters, PAGE_LINES } from "./text.js";

export interface BookVariant {
  id: string;
  /** The file extension the book is stored under; a mismatch variant has bytes of another format. */
  format: "pdf" | "epub";
  /**
   * `clean`: well-formed, the text must come out. `recovered`: damaged, but real converters still
   * get the text. `broken`: no text can come out, and the user needs to be told why.
   */
  kind: "clean" | "recovered" | "broken";
  build: () => Promise<Buffer>;
  /** What a reader of this file should do, in words. */
  expect: string;
  /** The ErrorCode extracting a `broken` row gives (#20); undefined for rows whose text comes out. */
  code?: ErrorCode;
  /** Strings that must be in the extracted text of a `clean` or `recovered` book. */
  markers: string[];
  /** False when the bytes differ per build (an encrypted PDF has a random key). */
  deterministic: boolean;
}

const marker = (id: string, chapter = 1): string => `marker-${id}-ch${chapter}`;

/** The default PDF of a row: one page of Latin text that carries the row's marker. */
const plainPdf = (id: string, options: PdfOptions = {}): Promise<Buffer> =>
  buildPdf({
    pages: [
      { lines: [`Page one. The marker is ${marker(id)}.`, "The lighthouse keeper counted the ships.", ...PAGE_LINES] },
    ],
    ...options,
  });

function pdf(id: string, options: PdfOptions = {}, kind: BookVariant["kind"] = "clean"): BookVariant {
  return {
    id: `pdf-${id}`,
    format: "pdf",
    kind,
    build: () => plainPdf(id, options),
    expect: "",
    markers: kind === "broken" ? [] : [marker(id)],
    deterministic: true,
  };
}

function epub(id: string, kind: BookVariant["kind"], options: EpubOptions = {}): BookVariant {
  return {
    id: `epub-${id}`,
    format: "epub",
    kind,
    build: () => Promise.resolve(buildEpub({ id, ...options })),
    expect: "",
    markers: kind === "broken" ? [] : [marker(id)],
    deterministic: true,
  };
}

/** A row with its expectation, built from a base row. */
const row = (base: BookVariant, expect: string, change: Partial<BookVariant> = {}): BookVariant => ({
  ...base,
  expect,
  ...change,
});

/** Bytes of another format under this row's extension: the file lies about what it is. */
const lying = (base: BookVariant, bytes: () => Promise<Buffer>, expect: string): BookVariant =>
  row(base, expect, { kind: "broken", markers: [], build: bytes, code: "file_corrupted" });

const cyrillicPdf = (): Promise<Buffer> =>
  buildPdf({ pages: [{ lines: ["Маяк стоял на краю острова.", `Маркер: ${marker("cyr")}.`, ...PAGE_LINES] }] });

const ligaturePdf = (): Promise<Buffer> =>
  buildPdf({ pages: [{ lines: [`Ligatures: ﬁnal ﬂow oﬃce. ${marker("liga")}.`, ...PAGE_LINES] }] });

export const PDF_VARIANTS: BookVariant[] = [
  row(
    pdf("text", { pages: [{ lines: [`Page one. ${marker("text")}.`, ...PAGE_LINES] }, { lines: ["Page two."] }] }),
    "text of both pages",
  ),
  row({ ...pdf("cyr"), build: cyrillicPdf }, "Cyrillic text decoded from the embedded font"),
  row(
    { ...pdf("liga"), build: ligaturePdf },
    "text keeps the ligature characters U+FB01, U+FB02; the normaliser turns them into letters",
  ),
  row(pdf("scanned", { pages: [{ image: true }] }, "broken"), "no text layer: a scan, and Calibre has no OCR", {
    code: "no_text_layer",
  }),
  {
    ...row(pdf("encrypted", { userPassword: "secret" }, "broken"), "encrypted: the text needs a password", {
      code: "file_encrypted",
    }),
    deterministic: false,
  },
  row(
    { ...pdf("truncated", {}, "broken"), build: () => plainPdf("truncated").then(truncateHalf) },
    "corrupt: the file is cut short, the cross-reference table is lost",
    { code: "file_corrupted" },
  ),
  lying(pdf("zero-bytes"), () => Promise.resolve(Buffer.alloc(0)), "empty file"),
  lying(
    pdf("epub-bytes"),
    () => Promise.resolve(buildEpub({ id: "lie" })),
    "format mismatch: an EPUB stored under a .pdf name",
  ),
  row(
    { ...pdf("wrong-startxref", {}, "recovered"), build: () => plainPdf("wrong-startxref").then(wrongStartxref) },
    "readers rebuild the cross-reference table and still get the text",
  ),
  row(
    { ...pdf("junk-header", {}, "recovered"), build: () => plainPdf("junk-header").then(junkBeforeHeader) },
    "readers skip the junk before the header and still get the text",
  ),
];

export const EPUB_VARIANTS: BookVariant[] = [
  row(epub("nav", "clean", { toc: "nav" }), "EPUB 3: table of contents from nav.xhtml"),
  row(epub("ncx", "clean", { toc: "ncx" }), "EPUB 2: table of contents from toc.ncx"),
  row(epub("both", "clean"), "nav and NCX together"),
  row(epub("no-toc", "clean", { toc: "none" }), "no table of contents: the text still comes out"),
  row(epub("cyr", "clean", { chapters: cyrillicChapters("cyr"), language: "ru" }), "Cyrillic text in UTF-8 chapters"),
  row(
    epub("cyr-names", "clean", { fileNames: "cyrillic", chapters: cyrillicChapters("cyr-names") }),
    "Cyrillic and spaces in chapter file names: raw in the zip, percent-encoded in the OPF",
  ),
  row(epub("figures", "clean", { images: "figures" }), "figure with figcaption, img with and without alt"),
  row(epub("unclosed-p", "recovered", { markup: unclosedParagraphs }), "markup: paragraphs never closed"),
  row(
    epub("sloppy", "recovered", { markup: sloppyMarkup }),
    "markup: unknown entities, a bare ampersand, crossed nesting",
  ),
  row(epub("control-chars", "recovered", { markup: controlCharacters }), "markup: control characters XML forbids"),
  row(epub("bare-text", "recovered", { markup: bareText }), "markup: body text without any element"),
  row(epub("no-mimetype", "recovered", { entries: withoutMimetype }), "container: no mimetype entry"),
  row(epub("mimetype-last", "recovered", { entries: mimetypeLast }), "container: mimetype is not the first entry"),
  row(epub("no-container", "recovered", { entries: withoutContainer }), "container: no container.xml"),
  row(
    epub("missing-opf", "recovered", { entries: containerToMissingOpf }),
    "container: container.xml points to an OPF that is not there",
  ),
  row(
    epub("font-obfuscation", "recovered", { entries: withEncryption("font-obfuscation") }),
    "encryption.xml lists only font obfuscation: not DRM",
  ),
  row(
    epub("drm", "broken", { entries: withEncryption("content") }),
    "DRM: encryption.xml encrypts a chapter, the text cannot be read",
    { code: "file_encrypted" },
  ),
  row(
    epub("image-only", "broken", { images: "pages", toc: "none" }),
    "no text layer: pages are images, a scan packed as an EPUB",
    { code: "no_text_layer" },
  ),
  {
    ...row(epub("truncated", "broken"), "corrupt: the zip is cut short", { code: "file_corrupted" }),
    build: () => Promise.resolve(truncateHalf(buildEpub({ id: "truncated" }))),
  },
  lying(epub("zero-bytes", "broken"), () => Promise.resolve(Buffer.alloc(0)), "empty file"),
  lying(epub("pdf-bytes", "broken"), () => buildPdf(), "format mismatch: a PDF stored under an .epub name"),
];

export const BOOK_VARIANTS: BookVariant[] = [...PDF_VARIANTS, ...EPUB_VARIANTS];

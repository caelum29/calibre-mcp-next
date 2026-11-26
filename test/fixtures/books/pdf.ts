// Builds PDF files for tests: text PDFs in Latin or Cyrillic, a scan (a page that holds only an
// image) and an encrypted one. Text is set in an embedded Liberation Sans subset (font/), because
// the standard fonts have no Cyrillic. Dates and ids are fixed, so the same input gives the same
// bytes; an encrypted PDF is the exception (random key and salt).
import { readFileSync } from "node:fs";
import { PDFDocument, type PDFFont } from "@cantoo/pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import { pngImage } from "./image.js";

export interface PdfPage {
  /** Text lines, top to bottom. Omit for an image-only page. */
  lines?: string[];
  /** Draw a full-page image (the scan of a printed page). */
  image?: boolean;
}

export interface PdfOptions {
  title?: string;
  pages?: PdfPage[];
  /** Lock the document with a user password: no text can be read without it. */
  userPassword?: string;
}

const FONT_BYTES = readFileSync(new URL("./font/LiberationSans-subset.ttf", import.meta.url));
const FIXED_DATE = new Date("2026-01-01T00:00:00Z");
const PAGE = { width: 595, height: 842 } as const; // A4 in points
const MARGIN = 56;
const SIZE = 12;
const LEADING = 18;

/** Draws one page; `index` seeds the scan image so pages differ. */
async function drawPage(doc: PDFDocument, font: PDFFont, [page, index]: [PdfPage, number]): Promise<void> {
  const sheet = doc.addPage([PAGE.width, PAGE.height]);
  page.lines?.forEach((line, row) => {
    sheet.drawText(line, { x: MARGIN, y: PAGE.height - MARGIN - row * LEADING, size: SIZE, font });
  });
  if (page.image) {
    const png = await doc.embedPng(pngImage(64, index));
    sheet.drawImage(png, { x: 0, y: 0, width: PAGE.width, height: PAGE.height });
  }
}

/** A PDF as bytes. Defaults to one page of Latin text. */
export async function buildPdf(options: PdfOptions = {}): Promise<Buffer> {
  const doc = await PDFDocument.create({ updateMetadata: false });
  doc.registerFontkit(fontkit);
  doc.setTitle(options.title ?? "Test Book");
  doc.setAuthor("Test Author");
  doc.setProducer("calibre-mcp-next test fixtures");
  doc.setCreator("calibre-mcp-next test fixtures");
  doc.setCreationDate(FIXED_DATE);
  doc.setModificationDate(FIXED_DATE);
  const font = await doc.embedFont(FONT_BYTES, { subset: false });
  const pages = options.pages ?? [{ lines: ["The lighthouse keeper counted the ships."] }];
  for (const [index, page] of pages.entries()) {
    await drawPage(doc, font, [page, index]);
  }
  if (options.userPassword !== undefined) {
    doc.encrypt({ userPassword: options.userPassword, ownerPassword: `${options.userPassword}-owner` });
  }
  return Buffer.from(await doc.save({ useObjectStreams: false }));
}

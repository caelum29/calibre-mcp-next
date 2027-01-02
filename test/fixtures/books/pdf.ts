// Builds PDF files for tests: text PDFs in Latin or Cyrillic, a scan (a page that holds only an
// image), placed figures and an encrypted one. Text is set in an embedded Liberation Sans subset (font/), because
// the standard fonts have no Cyrillic. Dates and ids are fixed, so the same input gives the same
// bytes; an encrypted PDF is the exception (random key and salt).
import { readFileSync } from "node:fs";
import { degrees, PDFDocument, PDFHexString, PDFName, type PDFFont, type PDFRef } from "@cantoo/pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import { pngImage } from "./image.js";

export interface PdfPage {
  /** Shown turned a quarter clockwise, as a wide table is. */
  turned?: boolean;
  /** Text lines, top to bottom. Omit for an image-only page. */
  lines?: string[];
  /** Draw a full-page image (the scan of a printed page). */
  image?: boolean;
  /** Text, raster images and line drawings placed on the page, drawn in this order. */
  items?: PdfItem[];
}

/** Left, top, right and bottom in points, from the top left corner of the page. */
export type PdfBox = [left: number, top: number, right: number, bottom: number];

/** One thing placed on a page. */
export type PdfItem =
  /** One line whose top left corner is at `at`, 10 points high unless `size` says otherwise. */
  | { text: string; at: [left: number, top: number]; size?: number }
  /** A raster image of `pixels` squared; the same `seed` is the same image. */
  | { raster: number; box: PdfBox; pixels?: number }
  /** A frame with a cross in it, drawn with lines: no raster image. */
  | { drawing: PdfBox };

export interface PdfOptions {
  title?: string;
  pages?: PdfPage[];
  /** Lock the document with a user password: no text can be read without it. */
  userPassword?: string;
  /** Bookmarks, top level only, each pointing at a 1-based page. */
  outline?: { title: string; page: number }[];
}

const FONT_BYTES = readFileSync(new URL("./font/LiberationSans-subset.ttf", import.meta.url));
const FIXED_DATE = new Date("2026-01-01T00:00:00Z");
const PAGE = { width: 595, height: 842 } as const; // A4 in points
const MARGIN = 56;
const SIZE = 12;
const LEADING = 18;

/** Draws one placed item. */
async function drawItem(doc: PDFDocument, font: PDFFont, item: PdfItem): Promise<void> {
  const sheet = doc.getPage(doc.getPageCount() - 1);
  if ("text" in item) {
    const { text, at, size = 10 } = item;
    sheet.drawText(text, { x: at[0], y: PAGE.height - at[1] - size, size, font });
    return;
  }
  const [left, top, right, bottom] = "raster" in item ? item.box : item.drawing;
  const frame = { x: left, y: PAGE.height - bottom, width: right - left, height: bottom - top };
  if ("raster" in item) {
    sheet.drawImage(await doc.embedPng(pngImage(item.pixels ?? 64, item.raster)), frame);
    return;
  }
  sheet.drawRectangle({ ...frame, borderWidth: 1 });
  const corners = [PAGE.height - top, PAGE.height - bottom] as const;
  sheet.drawLine({ start: { x: left, y: corners[0] }, end: { x: right, y: corners[1] } });
  sheet.drawLine({ start: { x: left, y: corners[1] }, end: { x: right, y: corners[0] } });
}

/** Draws one page; `index` seeds the scan image so pages differ. */
async function drawPage(doc: PDFDocument, font: PDFFont, [page, index]: [PdfPage, number]): Promise<void> {
  const sheet = doc.addPage([PAGE.width, PAGE.height]);
  if (page.turned) sheet.setRotation(degrees(90));
  page.lines?.forEach((line, row) => {
    sheet.drawText(line, { x: MARGIN, y: PAGE.height - MARGIN - row * LEADING, size: SIZE, font });
  });
  if (page.image) {
    const png = await doc.embedPng(pngImage(64, index));
    sheet.drawImage(png, { x: 0, y: 0, width: PAGE.width, height: PAGE.height });
  }
  for (const item of page.items ?? []) await drawItem(doc, font, item);
}

/** Adds a flat outline (bookmarks): an /Outlines dictionary with one item per entry. */
function addOutline(doc: PDFDocument, entries: readonly { title: string; page: number }[]): void {
  const { context } = doc;
  const root = context.nextRef();
  const refs: PDFRef[] = entries.map(() => context.nextRef());
  entries.forEach((entry, i) => {
    const item = context.obj({
      Title: PDFHexString.fromText(entry.title),
      Parent: root,
      Dest: [doc.getPage(entry.page - 1).ref, "XYZ", null, null, null],
    });
    const prev = refs[i - 1];
    const next = refs[i + 1];
    if (prev) item.set(PDFName.of("Prev"), prev);
    if (next) item.set(PDFName.of("Next"), next);
    const ref = refs[i];
    if (ref) context.assign(ref, item);
  });
  const [first, last] = [refs[0], refs.at(-1)];
  if (!first || !last) return;
  context.assign(root, context.obj({ Type: "Outlines", First: first, Last: last, Count: refs.length }));
  doc.catalog.set(PDFName.of("Outlines"), root);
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
  if (options.outline) addOutline(doc, options.outline);
  if (options.userPassword !== undefined) {
    doc.encrypt({ userPassword: options.userPassword, ownerPassword: `${options.userPassword}-owner` });
  }
  return Buffer.from(await doc.save({ useObjectStreams: false }));
}

// Catalog scenarios of calibre_get_figures; the order is the one the catalog property takes (its first is used).
import { BOOK_TEXT_SOURCE } from "../../../src/app/ports/book-text.js";
import { IMAGE_CONVERTER, PDF_IMAGE_READER } from "../../../src/app/ports/converters.js";
import { FIGURE_INVENTORY_SOURCE } from "../../../src/app/ports/figure-inventory.js";
import { figureHandle } from "../../../src/domain/figures/figure-handle.js";
import { aBook } from "../../fakes/builders.js";
import { FakeBookTextSource } from "../../fakes/fake-book-text-source.js";
import { FakeContentServer, formatFileKey } from "../../fakes/fake-content-server.js";
import { FakeFigureInventorySource } from "../../fakes/fake-figure-inventory-source.js";
import { FakeImageConverter } from "../../fakes/fake-image-converter.js";
import { FakePdfImageReader } from "../../fakes/fake-pdf-image-reader.js";
import { BOOK_42, myBooks } from "../shelves.js";
import type { Scenario } from "./scenario.js";

// Book 42 as a PDF of two pages, the second a section with every Figure; the label 1-1 stands on two of them.
const TEXT = "Fluent Python.\n\fPart I\nFigure 1-1. The data model.\nFigure 1-3.\n\f";
const pdfOutline = [{ title: "Part I", level: 1, page: 2 }];
const model = { index: 0, page: 2, label: "1-1", caption: "The data model.", offset: TEXT.indexOf("Figure 1-1") };
const cards = { index: 1, page: 2, label: "1-2", caption: "A sequence of cards." };
const bare = { index: 4, page: 2, label: "1-3", caption: "", offset: TEXT.indexOf("Figure 1-3") };
const repeated = Array.from({ length: 12 }, (_, i) => ({ index: 5 + i, page: 2, label: "7", caption: `Plate ${i}.` }));
const source = { libraryId: myBooks.id, bookId: 42, format: "pdf" };

const shelf = () =>
  new FakeContentServer({
    info: { libraries: [myBooks], defaultLibraryId: myBooks.id },
    books: { [myBooks.id]: [aBook({ id: 42, formats: ["PDF"] })] },
    files: { [formatFileKey(myBooks.id, 42, "PDF")]: new TextEncoder().encode("%PDF") },
  });

const ports =
  ({ bytesAt, macOs = true }: { bytesAt?: (maxSide: number) => number; macOs?: boolean } = {}) =>
  () => {
    const texts = new FakeBookTextSource({ "My_Books/42": { pdf: { text: TEXT, outlineSources: { pdfOutline } } } });
    const inventory = { figures: [model, cards, bare, ...repeated] };
    const converter = new FakeImageConverter(bytesAt);
    if (!macOs) converter.leaveMacOs();
    return [
      { token: BOOK_TEXT_SOURCE, value: texts },
      { token: FIGURE_INVENTORY_SOURCE, value: new FakeFigureInventorySource(texts, { "My_Books/42": inventory }) },
      { token: PDF_IMAGE_READER, value: new FakePdfImageReader({ pageCount: 2 }) },
      { token: IMAGE_CONVERTER, value: converter },
    ];
  };

const tool = "calibre_get_figures";

export const getFiguresScenarios: Scenario[] = [
  {
    title: "Figures by label, one of them not in the Book",
    tool,
    args: { book_id: 42, labels: ["1-1", "1-3", "9-9"] },
    server: shelf,
    ports: ports(),
    logged: BOOK_42,
  },
  {
    title: "Figures by handle",
    tool,
    args: { handles: [figureHandle(source, model), figureHandle(source, cards)] },
    server: shelf,
    ports: ports(),
    logged: BOOK_42,
  },
  {
    title: "pages, one of them past the last",
    tool,
    args: { book_id: 42, pages: [1, 9] },
    server: shelf,
    ports: ports(),
    logged: BOOK_42,
  },
  {
    title: "a label on more Figures than a call shows",
    tool,
    args: { book_id: 42, labels: ["7"], detail: "high" },
    server: shelf,
    ports: ports(),
    logged: BOOK_42,
  },
  {
    title: "an image too large for the result",
    tool,
    args: { book_id: 42, labels: ["1-2"] },
    server: shelf,
    ports: ports({ bytesAt: () => 2_000_000 }),
    logged: BOOK_42,
  },
  {
    title: "nothing named, refused before the Library is chosen",
    tool,
    args: { book_id: 42 },
    server: shelf,
    ports: ports(),
    logged: { bookIds: [42] },
  },
  {
    title: "no macOS",
    tool,
    args: { book_id: 42, pages: [1] },
    server: shelf,
    ports: ports({ macOs: false }),
    logged: { bookIds: [42] },
  },
  {
    title: "a handle of a Figure that changed",
    tool,
    args: { handles: [figureHandle(source, { ...model, caption: "Another." })] },
    server: shelf,
    ports: ports(),
    logged: { libraryId: myBooks.id },
  },
];

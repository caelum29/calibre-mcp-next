// The Widget views as served: the HTML calibre-mcp's cover board and book card ported in
// src/tools/widgets/views/ (inlined into generated.ts by `pnpm widgets`), with their placeholders filled.
import { BOARD_TEMPLATE, CARD_TEMPLATE } from "./generated.js";

// what the views report as their appInfo version in ui/initialize
const VIEW_VERSION = "next";

/** The Cover board's HTML, served as `ui://calibre/cover-board.html`: the shelf layout first, coverflow a click away. */
export const COVER_BOARD_HTML = BOARD_TEMPLATE.replaceAll("__VERSION__", VIEW_VERSION).replaceAll(
  "__VARIANT__",
  "shelf",
);

/** The Book card's HTML, served as `ui://calibre/book-card.html`. */
export const BOOK_CARD_HTML = CARD_TEMPLATE.replaceAll("__VERSION__", VIEW_VERSION);

/** The Reader's HTML, served as `ui://calibre/reader.html`. Not implemented yet (#714). */
export const READER_HTML = "";

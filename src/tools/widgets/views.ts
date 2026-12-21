// The Widget views as served: the cover board and the book card ported from calibre-mcp, and the Reader
// (ADR-0051), each inlined from src/tools/widgets/views/ into generated.ts by `pnpm widgets`, with their
// placeholders filled; the Reader's are pdf.js itself, from pdfjs.generated.json, and limits and
// the fence legend it shares with the server.
import { LONG_VALUE_CHARS } from "../../domain/book-text/long-value.js";
import { UNTRUSTED_FENCE_LEGEND } from "../../domain/book-text/untrusted-fence.js";
import { READER_CHUNK_LIMIT } from "../../domain/widget/reader-text.js";
import { BOARD_TEMPLATE, CARD_TEMPLATE, READER_TEMPLATE } from "./generated.js";
import pdfjs from "./pdfjs.generated.json" with { type: "json" };

// what the views report as their appInfo version in ui/initialize
const VIEW_VERSION = "next";

/** The Cover board's HTML, served as `ui://calibre/cover-board.html`: the shelf layout first, coverflow a click away. */
export const COVER_BOARD_HTML = BOARD_TEMPLATE.replaceAll("__VERSION__", VIEW_VERSION).replaceAll(
  "__VARIANT__",
  "shelf",
);

/** The Book card's HTML, served as `ui://calibre/book-card.html`. */
export const BOOK_CARD_HTML = CARD_TEMPLATE.replaceAll("__VERSION__", VIEW_VERSION);

/** What each placeholder of the Reader's template stands for. */
const READER_PARTS: Record<string, string> = {
  __VERSION__: VIEW_VERSION,
  __CHUNK__: String(READER_CHUNK_LIMIT.max),
  // the Reader state fences Book text as a tool result does (#719)
  __LONG_VALUE__: String(LONG_VALUE_CHARS),
  __FENCE_LEGEND__: JSON.stringify(UNTRUSTED_FENCE_LEGEND),
  __PDFJS_LICENSES__: pdfjs.licenses,
  __PDFJS_DATA__: JSON.stringify(pdfjs.data),
  __PDFJS_WORKER__: pdfjs.worker,
  __PDFJS__: pdfjs.main,
};

/** The Reader's HTML, served as `ui://calibre/reader.html`: pdf.js and its worker inlined, nothing loaded (ADR-0051). */
export const READER_HTML = READER_TEMPLATE.replaceAll(
  /__(?:VERSION|CHUNK|LONG_VALUE|FENCE_LEGEND|PDFJS(?:_[A-Z]+)?)__/g,
  // a function, as a replacement string would expand the $& and $' inside pdf.js
  (placeholder) => READER_PARTS[placeholder] ?? placeholder,
);

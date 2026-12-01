// MCP Apps names the Widget tools share (SEP-1865, ADR-0012): the ui:// resources of the Cover board
// and the Book card, their MIME type, the `_meta.ui` a tool carries, and a cover as an image block.
// Plain `@Tool({ _meta })` and `@Resource` carry all of it; only the capability needs an extension.
import type { BookCover } from "../../domain/book/book.js";
import type { ImageBlock } from "./types.js";

/** The MIME type an MCP Apps host renders as a Widget. */
export const WIDGET_MIME_TYPE = "text/html;profile=mcp-app";

/** The Cover board, drawn beside calibre_find_books. */
export const COVER_BOARD_URI = "ui://calibre/cover-board.html";

/** The Book card, drawn beside calibre_get_book. */
export const BOOK_CARD_URI = "ui://calibre/book-card.html";

/** The `_meta.ui` of a tool whose result a host draws with the Widget at `resourceUri`. */
export const drawnWith = (resourceUri: string) => ({ ui: { resourceUri } });

/**
 * The `_meta.ui` of a tool only a Widget calls. Every client gets the same tools/list: one that
 * varied with the client's capabilities breaks MCP Apps when clients share it (#24 comment,
 * anthropics/claude-code#103924); hosts leave such a tool out of the model's list.
 */
export const APP_ONLY = { ui: { visibility: ["app"] } };

/** A cover as an image block, the way a Widget gets it from this server rather than from Calibre. */
export const imageOf = (cover: BookCover): ImageBlock => ({
  type: "image",
  data: Buffer.from(cover.bytes).toString("base64"),
  mimeType: cover.mimeType,
});

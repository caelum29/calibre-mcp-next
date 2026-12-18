// MCP Apps names the Widget tools share (SEP-1865, ADR-0012): the ui:// resources of the Cover board,
// the Book card and the Reader, their MIME type, the `_meta.ui` a tool carries, and a cover as an image block.
// Plain `@Tool({ _meta })` and `@Resource` carry all of it; only the capability needs an extension.
import { Logger } from "@nestjs/common";
import type { BookCover } from "../../domain/book/book.js";
import type { Result } from "../../domain/kernel/result.js";
import type { SignerUnavailable } from "../../domain/widget/widget-handle.js";
import type { ImageBlock } from "./types.js";

/** The MIME type an MCP Apps host renders as a Widget. */
export const WIDGET_MIME_TYPE = "text/html;profile=mcp-app";

/** The Cover board, drawn beside calibre_find_books. */
export const COVER_BOARD_URI = "ui://calibre/cover-board.html";

/** The Book card, drawn beside calibre_get_book. */
export const BOOK_CARD_URI = "ui://calibre/book-card.html";

/** The Reader, drawn beside calibre_show_book (ADR-0051). */
export const READER_URI = "ui://calibre/reader.html";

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

const logger = new Logger("Widgets");

/**
 * The handle a result offers its Widget, or null when the Signer could not sign one: the result is
 * complete without it, and the Server log says how to get the Widgets back (#24).
 */
export function offeredHandle(issued: Result<string, SignerUnavailable>): string | null {
  if (issued.ok) return issued.value;
  logger.warn(
    `no Widget handle, the Widgets stay empty: ${issued.error.reason}. ` +
      "Set CALIBRE_MCP_SECRET, or make the Data directory writable.",
  );
  return null;
}

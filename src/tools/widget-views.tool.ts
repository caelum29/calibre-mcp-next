// The Widget views as MCP Apps resources (SEP-1865, ADR-0012): the HTML a host draws beside
// calibre_find_books (the Cover board) and calibre_get_book (the Book card). No tool here: the views
// get their data from the app-only tools; a plain @Resource with the MCP Apps MIME type is all it takes.
import { Injectable } from "@nestjs/common";
import { Resource } from "@nestjs/mcp";
import { BOOK_CARD_URI, COVER_BOARD_URI, WIDGET_MIME_TYPE } from "./kit/widgets.js";
import { BOOK_CARD_HTML, COVER_BOARD_HTML } from "./widgets/views.js";
import type { Toolset } from "../domain/kernel/toolset.js";

/** The `ui://` resources of the Cover board and the Book card. */
@Injectable()
export class WidgetViews {
  /** Served with core: only the Widgets of core tools draw these views (#178). */
  static readonly toolset: Toolset = "core";

  @Resource({
    uri: COVER_BOARD_URI,
    name: "cover_board",
    title: "Cover board",
    description: "The covers of the Books a calibre_find_books result lists, drawn beside it.",
    mimeType: WIDGET_MIME_TYPE,
  })
  coverBoard(): string {
    return COVER_BOARD_HTML;
  }

  @Resource({
    uri: BOOK_CARD_URI,
    name: "book_card",
    title: "Book card",
    description: "One Book's cover, details and downloads, drawn beside a calibre_get_book result.",
    mimeType: WIDGET_MIME_TYPE,
  })
  bookCard(): string {
    return BOOK_CARD_HTML;
  }
}

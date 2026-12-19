// The Reader's view as an MCP Apps resource (SEP-1865, ADR-0051, #714): the HTML a host draws beside
// calibre_show_book, with pdf.js inlined. No tool here: the view gets the PDF from calibre_reader_bytes and
// its header and Outline from calibre_reader.
// Apart from the other views because it comes and goes with the reader Toolset.
import { Injectable } from "@nestjs/common";
import { Resource } from "@nestjs/mcp";
import type { Toolset } from "../domain/kernel/toolset.js";
import { READER_URI, WIDGET_MIME_TYPE } from "./kit/widgets.js";
import { READER_HTML } from "./widgets/views.js";

/** The `ui://` resource of the Reader. */
@Injectable()
export class ReaderView {
  /** Served only when CALIBRE_MCP_TOOLSETS turns this Toolset on (#178). */
  static readonly toolset: Toolset = "reader";

  @Resource({
    uri: READER_URI,
    name: "reader",
    title: "Reader",
    description: "A Book's PDF, page by page as printed, drawn beside a calibre_show_book result.",
    mimeType: WIDGET_MIME_TYPE,
  })
  reader(): string {
    return READER_HTML;
  }
}

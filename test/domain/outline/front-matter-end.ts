// Where the Outline says the body of a Book text starts: what the ported tests of the Old server's second
// detector pass, `frontMatterEnd`, now ask (ADR-0065).
import { buildOutline } from "../../../src/domain/outline/book-outline.js";
import type { OutlineEntry } from "../../../src/domain/outline/pdf-outline.js";

/** The Front matter end of the Outline of `text`; 0 without Front matter. */
export const frontMatterEnd = (text: string, { outline }: { outline?: OutlineEntry[] } = {}): number =>
  buildOutline(text, outline ? { pdfOutline: outline } : {}).frontMatterEnd;

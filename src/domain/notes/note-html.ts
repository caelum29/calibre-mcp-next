// A Note's HTML (`/get-note-from-item-val`) as the Markdown the human sees (#181): the converter a
// Book's Comments go through too (#472), so the two never read Calibre's HTML two ways. Pure.
import { htmlMarkdown } from "../book-text/html-markdown.js";

/** The Note as Markdown, one line per paragraph, blanks within a line collapsed, empty lines dropped. */
export const noteMarkdown = (html: string): string => htmlMarkdown(html);

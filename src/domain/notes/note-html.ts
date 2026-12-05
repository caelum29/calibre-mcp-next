// A Note's HTML as plain text (#181): Calibre keeps a Note as HTML and `/get-note-from-item-val` hands
// it over as is. Blocks and line breaks become lines, inline markup keeps only its text, scripts and
// styles go. Linear: the tags come from the markup scanner, never a backtracking regex. Pure.
import { markupTags, type MarkupTag } from "../outline/markup-tags.js";
import { decodeEntities } from "../outline/pdf-outline.js";

/** Elements whose content is never text the human wrote. */
const HIDDEN = new Set(["head", "script", "style"]);

/** Elements that start or end a line of their own. */
const LINE_BREAKS = new Set("p div br hr li ul ol dl dt dd tr table blockquote pre h1 h2 h3 h4 h5 h6".split(" "));

const opensHidden = (tag: MarkupTag): boolean => !tag.closing && HIDDEN.has(tag.name) && !tag.attrs.endsWith("/");

/** The text between the tags, a newline for each tag that breaks a line, hidden elements left out. */
function rawText(html: string): string {
  let out = "";
  let pos = 0;
  let hiddenUntil: string | undefined;
  for (const tag of markupTags(html)) {
    if (hiddenUntil === undefined) out += html.slice(pos, tag.start);
    pos = tag.end;
    if (hiddenUntil !== undefined) {
      if (tag.closing && tag.name === hiddenUntil) hiddenUntil = undefined;
    } else if (opensHidden(tag)) {
      hiddenUntil = tag.name;
    } else if (LINE_BREAKS.has(tag.name)) {
      out += "\n";
    }
  }
  return hiddenUntil === undefined ? out + html.slice(pos) : out;
}

/** The Note's text, one line per paragraph, blanks within a line collapsed, empty lines dropped. */
export function noteText(html: string): string {
  return decodeEntities(rawText(html))
    .split("\n")
    .map((line) => line.replaceAll(/\s+/g, " ").trim())
    .filter((line) => line !== "")
    .join("\n");
}

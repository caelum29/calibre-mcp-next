// A Note's HTML as Markdown (#181, decided with Artem: what the human sees, without the markup): Calibre
// keeps a Note as HTML and `/get-note-from-item-val` hands it over as is. Blocks and line breaks become
// lines, bold and italics `**`/`*`, a list item `- `, a web or mail link `[text](url)`; scripts, styles,
// comments and images go, as the human never sees them as text. Linear: the tags come from the markup
// scanner, never a backtracking regex. Pure.
import { markupTags, type MarkupTag } from "../outline/markup-tags.js";
import { decodeEntities } from "../outline/pdf-outline.js";

/** Elements whose content is never text the human wrote. */
const HIDDEN = new Set(["head", "script", "style"]);

/** Elements that start or end a line of their own. */
const LINE_BREAKS = new Set("p div br hr li ul ol dl dt dd tr table blockquote pre h1 h2 h3 h4 h5 h6".split(" "));

/** Markdown's marks for bold and italics, by the element that makes them. */
const EMPHASIS = new Map([
  ["b", "**"],
  ["strong", "**"],
  ["i", "*"],
  ["em", "*"],
]);

/** A link's target: the `href` attribute, quoted or not. Linear: each class stops at its own delimiter. */
const HREF = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i;

/** Links the model can follow; anything else (`javascript:`, Calibre's own resources) keeps only its text. */
const FOLLOWABLE = /^(?:https?:|mailto:)/i;

const opensHidden = (tag: MarkupTag): boolean => !tag.closing && HIDDEN.has(tag.name) && !tag.attrs.endsWith("/");

/** The target of an opening `<a>`, when the model can follow it. */
function hrefOf(attrs: string): string | undefined {
  const [, double, single, bare] = HREF.exec(attrs) ?? [];
  const href = (double ?? single ?? bare ?? "").trim();
  return FOLLOWABLE.test(href) ? href : undefined;
}

/** A link's brackets: `[` where it opens, `](url)` where it closes; nothing for a link without a target. */
function linkMark(tag: MarkupTag, open: (string | undefined)[]): string {
  if (!tag.closing) {
    const href = hrefOf(tag.attrs);
    open.push(href);
    return href === undefined ? "" : "[";
  }
  const href = open.pop();
  return href === undefined ? "" : `](${href})`;
}

/** What a visible tag becomes: an emphasis mark, a link's bracket, a list item's dash, a line break or nothing. */
function markOf(tag: MarkupTag, openLinks: (string | undefined)[]): string {
  const emphasis = EMPHASIS.get(tag.name);
  if (emphasis !== undefined) return emphasis;
  if (tag.name === "a") return linkMark(tag, openLinks);
  if (tag.name === "li" && !tag.closing) return "\n- ";
  return LINE_BREAKS.has(tag.name) ? "\n" : "";
}

/** The text between the tags with each tag's Markdown, hidden elements left out. */
function rawMarkdown(html: string): string {
  let out = "";
  let pos = 0;
  let hiddenUntil: string | undefined;
  const openLinks: (string | undefined)[] = [];
  for (const tag of markupTags(html)) {
    if (hiddenUntil === undefined) out += html.slice(pos, tag.start);
    pos = tag.end;
    if (hiddenUntil !== undefined) {
      if (tag.closing && tag.name === hiddenUntil) hiddenUntil = undefined;
    } else if (opensHidden(tag)) {
      hiddenUntil = tag.name;
    } else {
      out += markOf(tag, openLinks);
    }
  }
  return hiddenUntil === undefined ? out + html.slice(pos) : out;
}

/** The Note as Markdown, one line per paragraph, blanks within a line collapsed, empty lines dropped. */
export function noteMarkdown(html: string): string {
  return decodeEntities(rawMarkdown(html))
    .split("\n")
    .map((line) => line.replaceAll(/\s+/g, " ").trim())
    .filter((line) => line !== "")
    .join("\n");
}

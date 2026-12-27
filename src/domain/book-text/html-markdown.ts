// Calibre's HTML as Markdown for a Note (#181): lines, `**`/`*`, `- ` items, `[text](url)` for web and mail
// links; or as plain text, for a Comments excerpt (#680) and the Book card (#475). Scripts, styles, comments
// and images go. Linear: tags come from the markup scanner. Pure.
import { markupTags, withoutComments, type MarkupTag } from "../outline/markup-tags.js";
import { decodeEntities } from "../outline/pdf-outline.js";
import { decodePlainEntities } from "./plain-entities.js";

/** Elements whose content is never text the human wrote. */
const HIDDEN = new Set(["head", "script", "style"]);

/** Elements that start or end a line of their own. */
const LINE_BREAKS = new Set("p div br hr li ul ol dl dt dd tr table blockquote pre h1 h2 h3 h4 h5 h6".split(" "));

/** Elements that also keep their text apart in plain text, which has no lines to do it. */
const PLAIN_BREAKS = new Set(["td", "th", "section", "article"]);

/** Markdown's marks for bold and italics, by the element that makes them. */
const EMPHASIS = new Map([
  ["b", "**"],
  ["strong", "**"],
  ["i", "*"],
  ["em", "*"],
]);

/**
 * A link's target: the `href` attribute, quoted or not, where an attribute starts (not `data-href`).
 * Linear: each class stops at its own delimiter.
 */
const HREF = /(?:^|\s)href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i;

/** Characters that would end or break `[text](url)`: percent-encoded in a target. */
const UNSAFE_IN_TARGET = /[\s()<>[\]]/g;

/** `c` as `%XX`, for the characters `encodeURIComponent` leaves alone too (`(`, `)`). */
const percentEncoded = (c: string): string => `%${(c.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(2, "0")}`;

/** Links the model can follow; anything else (`javascript:`, Calibre's own resources) keeps only its text. */
const FOLLOWABLE = /^(?:https?:|mailto:)/i;

const opensHidden = (tag: MarkupTag): boolean => !tag.closing && HIDDEN.has(tag.name) && !tag.attrs.endsWith("/");

/** The target of an opening `<a>`, when the model can follow it. */
function hrefOf(attrs: string): string | undefined {
  const [, double, single, bare] = HREF.exec(attrs) ?? [];
  const href = decodeEntities(double ?? single ?? bare ?? "").trim();
  return FOLLOWABLE.test(href) ? href.replaceAll(UNSAFE_IN_TARGET, percentEncoded) : undefined;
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
  return lineMarkOf(tag);
}

/** What a visible tag becomes in plain text: a space where it ends a line, else nothing, so a word stays whole. */
const plainMarkOf = (tag: MarkupTag): string => (LINE_BREAKS.has(tag.name) || PLAIN_BREAKS.has(tag.name) ? " " : "");

/** What a visible tag that is no emphasis or link becomes where lines are kept: a list item's dash or a line break. */
function lineMarkOf(tag: MarkupTag): string {
  if (tag.name === "li" && !tag.closing) return "\n- ";
  return LINE_BREAKS.has(tag.name) ? "\n" : "";
}

/** The text between the tags with what `mark` makes of each visible tag, hidden elements left out. */
function withMarks(html: string, mark: (tag: MarkupTag) => string): string {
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
    } else {
      out += mark(tag);
    }
  }
  return hiddenUntil === undefined ? out + html.slice(pos) : out;
}

/** The text between the tags with each tag's Markdown. */
function rawMarkdown(html: string): string {
  const openLinks: (string | undefined)[] = [];
  return withMarks(html, (tag) => markOf(tag, openLinks));
}

/** The text of `html`, entities decoded, with what `mark` makes of each visible tag. */
const plainWith = (html: string, mark: (tag: MarkupTag) => string): string =>
  decodePlainEntities(withMarks(withoutComments(html, ""), mark));

/** `html` as plain text on one line: tags dropped, entities decoded, runs of whitespace one space (#680). */
export function htmlPlainText(html: string): string {
  return plainWith(html, plainMarkOf).replaceAll(/\s+/g, " ").trim();
}

/** A list item whose text starts on the next line (`<li><p>…`) gets it on its own dash's line. */
function joinBareDashes(lines: string[]): string[] {
  const out: string[] = [];
  for (const line of lines) {
    if (out.at(-1) === "-") out[out.length - 1] = `- ${line}`;
    else out.push(line);
  }
  return out;
}

/** One line per paragraph: blanks within a line collapsed, empty lines dropped. */
function tidyLines(text: string): string {
  const lines = text
    .split("\n")
    .map((line) => line.replaceAll(/\s+/g, " ").trim())
    .filter((line) => line !== "");
  return joinBareDashes(lines).join("\n");
}

/** `html` as Markdown, one line per paragraph. */
export const htmlMarkdown = (html: string): string => tidyLines(decodeEntities(rawMarkdown(withoutComments(html, ""))));

/** `html` as plain text, one line per paragraph and `- ` item: for a human, who would read Markdown's marks as typos. */
export function htmlPlainLines(html: string): string {
  // A line break is only a space in HTML, but Calibre may store Comments without any markup, whose breaks are the text's.
  const source = markupTags(html).length > 0 ? html.replaceAll(/\s+/g, " ") : html;
  return tidyLines(plainWith(source, (tag) => lineMarkOf(tag) || plainMarkOf(tag)));
}

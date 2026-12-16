// The Comments sanitiser (ADR-0049, #515): HTML a model writes into a Book's Comments, rebuilt from
// the markup scanner's tokens so nothing of the input passes through as it came. Calibre stores what
// it is sent and its web UI shows it in a browser, so this is the only check between the two. Pure.
import { markupTags, withoutComments, withoutTags } from "../outline/markup-tags.js";
import { ALLOWED_ELEMENTS, HtmlWriter, type SanitisedHtml } from "./comments-html/html-writer.js";

export type { SanitisedHtml } from "./comments-html/html-writer.js";

/** What calibre_update_book's `comments` parameter says the sanitiser keeps, from the allow-list itself. */
export const KEPT_MARKUP_CLAUSE = `Kept: ${[...ALLOWED_ELEMENTS]
  .map((name) => (name === "a" ? "a (http, https, mailto href)" : name))
  .join(" ")}; the rest is removed and named`;

/** Elements removed with their content: what they hold is code, not text. */
const HIDDEN: ReadonlySet<string> = new Set(["script", "style"]);

/** Index of the first `</name>` after `from` among `tags`, or -1. */
function closingIndex(tags: ReturnType<typeof markupTags>, from: number, name: string): number {
  for (let i = from + 1; i < tags.length; i++) {
    if (tags[i]?.closing === true && tags[i]?.name === name) return i;
  }
  return -1;
}

/** A `<` that starts no element: a declaration, a processing instruction, a bogus closer, or text. */
function notAnElement(writer: HtmlWriter, raw: string): void {
  const first = raw.charAt(1);
  if (first === "!") writer.remove("<!…>");
  else if (first === "?") writer.remove("<?…>");
  // `</3>` is dropped as a browser drops it; `< 3 >` is text
  else if (first !== "/") writer.text(raw);
}

/**
 * `input` as HTML a Book's Comments may hold: the allow-list of ADR-0049, a link's href only for
 * http(s) and mailto, every text escaped, unclosed tags closed, stray closers dropped, script and
 * style gone with their content, loose text in <p>; with what was removed named.
 */
export function sanitiseCommentsHtml(input: string): SanitisedHtml {
  const source = withoutComments(input, "");
  const tags = markupTags(source);
  const writer = HtmlWriter.forInput(!tags.some((tag) => ALLOWED_ELEMENTS.has(tag.name)));
  if (source.length !== input.length) writer.remove("<!-- -->");
  let pos = 0;
  for (let i = 0; i < tags.length; i++) {
    const tag = tags[i];
    if (!tag) continue; // unreachable: `i` indexes `tags`
    writer.text(source.slice(pos, tag.start));
    pos = tag.end;
    if (tag.name === "") {
      notAnElement(writer, source.slice(tag.start, tag.end));
    } else if (HIDDEN.has(tag.name) && !tag.closing) {
      writer.remove(`<${tag.name}>`);
      // unclosed, it runs to the end, as a browser reads it
      i = closingIndex(tags, i, tag.name);
      if (i === -1) return writer.finish();
      pos = tags[i]?.end ?? pos;
    } else {
      writer.tag(tag.name, tag.closing, tag.attrs);
    }
  }
  writer.text(source.slice(pos));
  return writer.finish();
}

/** Whether sanitised HTML shows any text: one that shows none is not a value to store. */
export const holdsText = (html: string): boolean => withoutTags(html, "").trim() !== "";

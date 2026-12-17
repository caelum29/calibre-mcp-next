// The lost-markup rule of a Comments write (ADR-0049, #672): which elements of the old Comments the
// new value no longer holds, so a table or a heading that goes is seen before it is hard to undo. Pure.
import { markupTags, withoutComments } from "../outline/markup-tags.js";

/**
 * HTML's elements, obsolete ones included, and svg and math. A lost name is reported outside the
 * Untrusted fence and Calibre stores Comments unsanitised, so `<Ignore-previous-instructions>` or
 * `List<String>` must name nothing.
 */
const HTML_ELEMENTS: ReadonlySet<string> = new Set(
  [
    "a abbr acronym address applet area article aside audio b base basefont bdi bdo big blink blockquote body br button",
    "canvas caption center cite code col colgroup data datalist dd del details dfn dialog dir div dl dt",
    "em embed fieldset figcaption figure font footer form frame frameset h1 h2 h3 h4 h5 h6 head header hgroup hr html",
    "i iframe img input ins kbd label legend li link main map mark marquee math menu meta meter nav nobr noframes noscript",
    "object ol optgroup option output p param picture pre progress q rp rt ruby",
    "s samp script search section select slot small source span strike strong style sub summary sup svg",
    "table tbody td template textarea tfoot th thead time title tr track tt u ul var video wbr",
  ]
    .join(" ")
    .split(" "),
);

/** The names of the elements `html` opens, in the order it first holds each. */
function elementNames(html: string | null): Set<string> {
  if (html === null) return new Set();
  const tags = markupTags(withoutComments(html, ""));
  return new Set(tags.flatMap((tag) => (tag.closing || !HTML_ELEMENTS.has(tag.name) ? [] : [tag.name])));
}

/** The elements `before` holds and `after` lacks, each once, in the order `before` first holds them. */
export function lostMarkup(before: string | null, after: string | null): string[] {
  const kept = elementNames(after);
  return [...elementNames(before)].filter((name) => !kept.has(name));
}

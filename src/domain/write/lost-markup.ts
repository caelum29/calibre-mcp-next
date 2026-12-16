// The lost-markup rule of a Comments write (ADR-0049, #672): which elements of the old Comments the
// new value no longer holds, so a table or a heading that goes is seen before it is hard to undo. Pure.
import { markupTags, withoutComments } from "../outline/markup-tags.js";

/** The names of the elements `html` opens, in the order it first holds each. */
function elementNames(html: string | null): Set<string> {
  if (html === null) return new Set();
  const tags = markupTags(withoutComments(html, ""));
  return new Set(tags.flatMap((tag) => (tag.name === "" || tag.closing ? [] : [tag.name])));
}

/** The elements `before` holds and `after` lacks, each once, in the order `before` first holds them. */
export function lostMarkup(before: string | null, after: string | null): string[] {
  const kept = elementNames(after);
  return [...elementNames(before)].filter((name) => !kept.has(name));
}

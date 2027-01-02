// How a call of calibre_get_figures names what it wants: in one of three ways, and up to 3. What it gets wrong comes
// back as what the model reads, since the refusal of a schema has no code and no next step. Pure.
import { err, ok, type Result } from "../kernel/result.js";
import { MAX_FIGURES } from "./figure-image.js";
import type { NamedFigures } from "./shown-figures.js";

/** The arguments of a call that name Figures or pages; an empty list is as good as none. */
export interface FigureNames {
  handles?: readonly string[] | undefined;
  labels?: readonly string[] | undefined;
  pages?: readonly number[] | undefined;
  bookId?: number | string | undefined;
}

const WAYS = "handles from calibre_list_figures; book_id with labels; or book_id with pages";

/** What the call names, or why it names nothing that can be shown. */
export function namedFigures({
  handles = [],
  labels = [],
  pages = [],
  bookId,
}: FigureNames): Result<NamedFigures, string> {
  const given = Object.entries({ handles, labels, pages }).filter(([, values]) => values.length > 0);
  const [first, second] = given;
  if (!first) return err(`Nothing to show was named. Name it in one way: ${WAYS}.`);
  if (second) {
    const both = given.map(([way]) => way).join(" and ");
    return err(`${both} were given together, and a call names Figures in one way: ${WAYS}. Make a call for each.`);
  }
  const [way, values] = first;
  if (values.length > MAX_FIGURES) {
    return err(
      `${values.length} ${way} were given, and a call shows up to ${MAX_FIGURES}. Pass the others in the next call.`,
    );
  }
  if (way === "handles") return ok({ by: "handles", handles });
  if (bookId === undefined) {
    return err(`${way} are those of one Book: pass its book_id too, as calibre_find_books gives it.`);
  }
  return ok(way === "labels" ? { by: "labels", id: bookId, labels } : { by: "pages", id: bookId, pages });
}

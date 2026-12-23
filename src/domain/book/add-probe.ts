// Match decision for calibre_add_books' duplicate check before upload (#204, #341, #555), ported
// from calibre-mcp's post-add probe. It asks the one Duplicate rule (#487) that calibre_find_duplicates
// uses, so they agree on what counts as a Duplicate. Pure; the searches live in src/app/add-books.ts.

import { duplicateReason } from "../curation/duplicates.js";
import { foldAccents, type CandidateBook } from "./normalize.js";

/** A just-added book that looks like it duplicates other books. */
export interface PossibleDuplicate {
  id: number;
  of: number[];
  reason: "isbn" | "title";
}

/**
 * The title before its subtitle — the first `:`, `(` or `[`, where the `similar` matcher also
 * cuts — or undefined when there is none. "Clean Code: A Handbook" → "Clean Code", so the probe
 * can search for the shorter book too (#370). ` - ` is not a cut: the matcher keys on it.
 */
export function mainTitle(title: string): string | undefined {
  const cut = title.search(/[:([]/);
  if (cut <= 0) return undefined;
  const main = title.slice(0, cut).trim();
  return main || undefined;
}

/**
 * Decide which candidates duplicate the just-added book under the Duplicate rule: the same ISBN, or
 * the same work. Only the book itself is excluded, so a copy added in the same call is a candidate
 * too (#341). Undefined when nothing matches.
 */
export function matchAddedBook(
  added: CandidateBook,
  candidates: readonly CandidateBook[],
): PossibleDuplicate | undefined {
  const reasons = candidates
    .filter((c) => c.id !== added.id)
    .flatMap((c) => {
      const reason = duplicateReason(added, c);
      return reason === undefined ? [] : [{ id: c.id, reason }];
    });
  const of = [...new Set(reasons.map((r) => r.id))].sort((a, b) => a - b);
  if (of.length === 0) return undefined;
  return { id: added.id, of, reason: reasons.some((r) => r.reason === "isbn") ? "isbn" : "title" };
}

// Case, accents, punctuation and spacing only: calibredb's own check already matched the
// authors, so anything looser than this could name a different book (#555). Symbols count, as "C++"
// is not "C" (#809), but for "<" and ">", which calibredb's check drops. "#" counts too, though it is
// punctuation to Unicode, as "C#" is not "C" (#811).
function titleKey(title: string): string {
  return foldAccents(title.toLowerCase()).replaceAll(/[^\p{L}\p{N}\p{M}\p{S}#]+|[<>]+/gu, "");
}

/**
 * The library book calibredb skipped an add against (#555): the ONE candidate whose title
 * equals `title` up to case, accents, spacing and punctuation other than `#`. Undefined when none or
 * several match — the skip result must never name the wrong book.
 */
export function pickSkippedMatch(title: string, candidates: CandidateBook[]): number | undefined {
  const key = titleKey(title);
  if (!key) return undefined;
  const hits = candidates.filter((c) => titleKey(c.title) === key);
  return hits.length === 1 ? hits[0]?.id : undefined;
}

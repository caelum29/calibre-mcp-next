// Author-name rules of the Metadata checks: why an author value looks wrong (#201), and the author
// sort a list of authors gives. Pure, clean-room heuristics from observed library data. Ported from
// calibre-mcp src/domain/curation/authors.ts and normalize.ts (ADR-0017): what the checks read.

/** Why an author value looks wrong; `undefined` from authorSuspectReason means it looks fine. */
export type AuthorSuspectReason = "comma" | "semicolon" | "no-letters";

/** Collapse runs of whitespace and trim. */
function collapseWs(s: string): string {
  return s.replaceAll(/\s+/g, " ").trim();
}

/**
 * Why a stored author value is suspect, or `undefined` if it looks like a real name. Calibre
 * keeps one person per author entry, so a comma means a glued list or an unflipped
 * "Last, First"; a year/number came from the filename; a trailing ";" is importer residue.
 */
export function authorSuspectReason(name: string): AuthorSuspectReason | undefined {
  if (!/\p{L}/u.test(name)) return "no-letters";
  if (name.includes(";")) return "semicolon";
  if (name.includes(",")) return "comma";
  return undefined;
}

/**
 * Whether a Book has an author that is a person: Calibre's "Unknown" is a placeholder, and a value
 * with no letters (a year, "2007") came from the file name (old #201).
 */
export function hasRealAuthor(authors: readonly string[]): boolean {
  return authors.some(
    (author) => author.trim().toLowerCase() !== "unknown" && authorSuspectReason(author) !== "no-letters",
  );
}

/** Trailing author-name suffixes kept after the surname in author-sort form. */
const SUFFIXES = new Set(["jr", "sr", "ii", "iii", "iv", "phd", "md"]);

/**
 * Heuristic "Firstname Lastname" → "Lastname, Firstname" (author-sort form). Independent
 * reimplementation from the documented convention — NOT a port of Calibre's GPL routine,
 * so it intentionally handles only the common cases:
 *  - already contains a comma  → returned unchanged
 *  - single token             → returned unchanged
 *  - trailing suffix (Jr/III) → kept after the surname ("Ralph Johnson Jr" → "Johnson, Ralph Jr")
 */
export function authorToAuthorSort(name: string): string {
  const trimmed = collapseWs(name);
  if (!trimmed || trimmed.includes(",")) return trimmed;

  const parts = trimmed.split(" ");
  if (parts.length < 2) return trimmed;

  let suffix = "";
  const last = parts.at(-1) ?? "";
  if (SUFFIXES.has(last.replaceAll(".", "").toLowerCase()) && parts.length > 2) {
    suffix = ` ${last}`;
    parts.pop();
  }

  const surname = parts.pop() ?? "";
  const given = parts.join(" ");
  return `${surname}, ${given}${suffix}`;
}

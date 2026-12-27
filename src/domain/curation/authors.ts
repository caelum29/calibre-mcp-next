// Author-name rules of the Metadata checks: why an author value looks wrong (#201), and the author
// sort a list of authors gives, and an author string split into names. Pure, clean-room heuristics from observed library data. Ported from
// calibre-mcp src/domain/curation/authors.ts and normalize.ts (ADR-0017): what the checks and the Metadata proposal read.

/** Why an author value looks wrong; `undefined` from authorSuspectReason means it looks fine. */
export type AuthorSuspectReason = "comma" | "semicolon" | "no-letters";

/** Calibre's placeholder for a Book without authors, and the one its metadata sources give when they know none. */
const UNKNOWN_AUTHORS = new Set(["", "unknown", "unknown author"]);

/** Whether an author value is a placeholder, not a name. */
export const isUnknownAuthor = (name: string): boolean => UNKNOWN_AUTHORS.has(name.trim().toLowerCase());

/** Collapse runs of whitespace and trim. */
function collapseWs(s: string): string {
  return s.replaceAll(/\s+/g, " ").trim();
}

/**
 * Turn one raw author string into clean "First Last" names:
 *  - "Graham, Paul" → ["Paul Graham"] (comma parts pair up as Last, First)
 *  - "Petre, Marian,Hoek, André van der" → ["Marian Petre", "André van der Hoek"]
 *  - "Ian Miell, Aidan Hobson Sayers" → two people (every comma part is a full name)
 * An odd mix that fits neither reading is returned unchanged rather than guessed at.
 */
export function splitAuthorString(raw: string): string[] {
  const s = collapseWs(raw).replace(/;+$/, "").trim();
  if (!s) return [];
  const parts = s.split(",").map(collapseWs).filter(Boolean);
  if (parts.length === 1) return parts;
  // every part has a space → a list of full names ("Jez Humble, Joanne Molesky")
  if (parts.every((p) => p.includes(" "))) return parts;
  if (parts.length % 2 !== 0) return [s];
  const names: string[] = [];
  for (let i = 0; i < parts.length; i += 2) names.push(`${parts[i + 1] ?? ""} ${parts[i] ?? ""}`);
  return names;
}

/** Split/flip every entry via {@link splitAuthorString}, dropping case-insensitive duplicates. */
export function normalizeAuthors(authors: readonly string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const name of authors.flatMap((author) => splitAuthorString(author))) {
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(name);
  }
  return out;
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

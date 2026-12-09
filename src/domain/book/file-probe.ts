// What this server reads from a local file before it uploads it (#33): the embedded title and
// authors, an ISBN from the first pages, and a title made from the file name when the file has
// none. The probe is the key of the duplicate check. Pure: the reading happens behind ports.
import { extractIsbns, scanIsbns, type IsbnCandidate } from "./extract-isbn.js";
import { looksLikeRawFilename, slugTitleQuery } from "./filename-guess.js";

/** Title and authors a file carries itself (a PDF's info, an EPUB's OPF); untrusted input. */
export interface EmbeddedMetadata {
  title?: string | undefined;
  authors?: string[] | undefined;
}

/** What the duplicate check and the metadata fix know of one file. */
export interface FileProbe {
  /** The embedded title, else one made from the file name. */
  title: string;
  /** The embedded authors; empty when the file names none. */
  authors: string[];
  /** A checksum-valid ISBN from the file's text, normalised. */
  isbn?: string | undefined;
}

/** A file name without its extension. */
const stem = (fileName: string): string => fileName.replace(/\.[^./]+$/, "");

/** Each word's first letter in upper case: "learning go" → "Learning Go". */
const titleCase = (words: string): string =>
  words.replaceAll(/(^|\s)(\p{Ll})/gu, (_, gap: string, letter: string) => gap + letter.toUpperCase());

/** The title a file name stands for: `learning-go-2nd-edition.epub` → "Learning Go 2nd Edition". */
export function titleFromFileName(fileName: string): string {
  const name = stem(fileName).trim();
  const words = slugTitleQuery(name);
  if (words === undefined) return name;
  // A slug is written in lower case: its words get the capitals a title has.
  return words === words.toLowerCase() ? titleCase(words) : words;
}

// Bare digit runs are looked for only in the first and last pages, where a book prints its own ISBN;
// a labelled "ISBN …" anywhere is safe (calibre-mcp src/app/isbn-scan.ts).
const ISBN_SCAN_CHARS = 20_000;

/** The PDF pages the ISBN scan reads: the copyright page sits in front, a back cover's barcode behind (#233). */
export const ISBN_SCAN_PAGES = { first: 20, last: 10 } as const;
/** One file's ISBN scan may take this long, as the Old server's; past it the file has no ISBN. */
export const ISBN_SCAN_TIMEOUT_MS = 30_000;
/** The extraction the ISBN scan asks for, so it never converts a whole long file (#233). */
export const ISBN_SCAN_BOUND = { pages: ISBN_SCAN_PAGES, timeoutMs: ISBN_SCAN_TIMEOUT_MS } as const;

/**
 * The file's own ISBN in its text: the first pages, then the last pages, then a labelled ISBN
 * anywhere. ISBNs of other books listed in ads are never it (#198).
 */
export function isbnInText(text: string): string | undefined {
  const front = extractIsbns(text.slice(0, ISBN_SCAN_CHARS))[0];
  if (front !== undefined || text.length <= ISBN_SCAN_CHARS) return front;
  return extractIsbns(text.slice(-ISBN_SCAN_CHARS))[0] ?? extractIsbns(text, 1, { labeledOnly: true })[0];
}

/** The most ISBN candidates calibre_find_isbn gives. */
export const ISBN_CANDIDATE_LIMIT = 5;

/**
 * The ISBN candidates of a Book's text, from the same places as {@link isbnInText}: the first pages and
 * the last pages, and only when they give none a labelled ISBN anywhere. An ISBN printed with its label comes before a bare one.
 */
export function isbnCandidatesInText(text: string, limit = ISBN_CANDIDATE_LIMIT): IsbnCandidate[] {
  const ends =
    text.length <= ISBN_SCAN_CHARS
      ? scanIsbns(text, limit)
      : [...scanIsbns(text.slice(0, ISBN_SCAN_CHARS), limit), ...scanIsbns(text.slice(-ISBN_SCAN_CHARS), limit)];
  // a labelled ISBN in the middle of a long text only counts when the ends give none: it may be an ad's (#198)
  const found = ends.length > 0 ? ends : scanIsbns(text, limit, { labeledOnly: true });
  const first = new Map<string, IsbnCandidate>();
  for (const candidate of found) if (!first.has(candidate.isbn)) first.set(candidate.isbn, candidate);
  // stable: within the labelled and the bare, the regions' own order stands
  return [...first.values()].toSorted((a, b) => Number(b.labeled) - Number(a.labeled)).slice(0, limit);
}

/** Calibre's placeholder for a Book without authors: not a name. */
const UNKNOWN = "unknown";

/** The probe of one file from what was read of it. */
export function probeFile(input: {
  fileName: string;
  embedded: EmbeddedMetadata;
  text?: string | undefined;
}): FileProbe {
  const { fileName, embedded } = input;
  const title = embedded.title?.trim() ?? "";
  // An embedded title that is itself a file name ("learning-go.epub") says no more than the name.
  const usable = title !== "" && !looksLikeRawFilename(title);
  const authors = (embedded.authors ?? []).map((a) => a.trim()).filter((a) => a !== "" && a.toLowerCase() !== UNKNOWN);
  return {
    title: usable ? title : titleFromFileName(fileName),
    authors,
    isbn: input.text === undefined ? undefined : isbnInText(input.text),
  };
}

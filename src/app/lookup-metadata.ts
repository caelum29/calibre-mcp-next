// Use-case: one Book looked up through the metadata sources its Library's owner set up in Calibre
// (ADR-0041, #461), by its ISBN, an ISBN in its text or its title, with a Metadata proposal for the
// Fields that are missing or weak. Read-only. Domain + ports only.
import type { Book } from "../domain/book/book.js";
import type { BookNotFound } from "../domain/book/book-details.js";
import { ISBN_SCAN_BOUND } from "../domain/book/file-probe.js";
import type { ConversionAborted } from "../domain/book-text/extraction-error.js";
import { quotable } from "../domain/book-text/long-value.js";
import { isKnownOlder } from "../domain/content-server/calibre-version.js";
import type { ContentServerError } from "../domain/content-server/content-server-error.js";
import { SIDE_DOWNLOAD_MS } from "../domain/content-server/download-total.js";
import type { NoIsbnReason } from "../domain/curation/isbn-finding.js";
import { scanBookForIsbns } from "../domain/curation/isbn-scan.js";
import {
  deSluggedTitleKey,
  isbnKey,
  storedIsbnKey,
  usableTitleKey,
  withKeyIsbn,
  type LookupKey,
} from "../domain/curation/lookup-key.js";
import { describeLookupError } from "../domain/curation/lookup-report-text.js";
import { foundMetadata, LOOKUP_START_MS, type LookupReport } from "../domain/curation/lookup-report.js";
import { METADATA_LOOKUP_SINCE, type LookupCandidate } from "../domain/curation/metadata-lookup.js";
import { buildProposal, chooseCandidate } from "../domain/curation/metadata-proposal.js";
import { err, ok, type Result } from "../domain/kernel/result.js";
import { inLibrary, type InLibrary } from "../domain/library/in-library.js";
import type { LibraryNotFound } from "../domain/library/library-choice.js";
import type { ContentServer } from "./ports/content-server.js";
import type { TextExtractor } from "./ports/converters.js";
import type { BookResolver } from "./ports/library-resolver.js";
import type { Clock, Settings } from "./ports/runtime.js";

type LookupMetadataServer = Pick<ContentServer, "libraryInfo" | "book" | "formatFile" | "lookupMetadata">;

/** What lookupMetadata runs over: the Content Server, the Library choice, the converters, the clock and the Settings. */
export interface LookupMetadataPorts {
  server: LookupMetadataServer;
  libraries: BookResolver;
  extractor: TextExtractor;
  clock: Clock;
  settings: Pick<Settings, "writeEnabled" | "serverUrl">;
}

/** One call of calibre_lookup_metadata, in camelCase. */
export interface LookupMetadataRequest {
  /** Library ID or display name; omitted = the default one. */
  library?: string | undefined;
  /** Numeric book id, or a uuid, bare or as `uuid:…`. */
  bookId: number | string;
  /** The tool call's signal: a cancelled call stops its download or conversion and starts no more lookups. */
  signal?: AbortSignal | undefined;
}

/** Every way the call is refused or fails; a Book no source knows is a report, not an error. */
export type LookupMetadataError =
  | ContentServerError
  | LibraryNotFound
  | InLibrary<ContentServerError | BookNotFound | ConversionAborted>;

/** The Book as the call read it. */
interface Target {
  libraryId: string;
  book: Book;
  startedAt: number;
}

/** What the keys tried so far gave. */
interface Trial {
  tried: string[];
  /** The result kept: the one whose title fits the Book's, else the first any key found. */
  best?: { key: LookupKey; candidate: LookupCandidate; ignoredFields: string[]; agrees: boolean };
  /** What the keys that were not looked up, or failed, leave to say. */
  warnings: string[];
}

/** What Calibre's metadata sources know of the Book, and what of it the Book lacks. */
export async function lookupMetadata(
  ports: LookupMetadataPorts,
  request: LookupMetadataRequest,
): Promise<Result<LookupReport, LookupMetadataError>> {
  const startedAt = ports.clock.now();
  const library = await ports.libraries.resolve({ requested: request.library, purpose: "read" });
  if (!library.ok) return library;
  const libraryId = library.value;
  const book = inLibrary(libraryId, await readBook(ports, libraryId, request.bookId));
  if (!book.ok) return book;
  const target: Target = { libraryId, book: book.value, startedAt };
  const chosen = inLibrary(libraryId, await keysOf(ports, target, request.signal));
  if (!chosen.ok) return chosen;
  const { keys, noIsbn } = chosen.value;
  const trial = inLibrary(libraryId, await tryKeys(ports, target, { keys, signal: request.signal }));
  if (!trial.ok) return trial;
  return ok({
    libraryId,
    bookId: book.value.id,
    title: book.value.title,
    writesOff: !ports.settings.writeEnabled,
    noIsbn: trial.value.tried.length === 0 ? noIsbn : null,
    ...reportOf(book.value, trial.value),
  });
}

/** The Book, on a Calibre that can look metadata up: an older one is refused before any text is read. */
async function readBook(
  { server, settings, libraries }: LookupMetadataPorts,
  libraryId: string,
  ref: number | string,
): Promise<Result<Book, ContentServerError | BookNotFound>> {
  const info = await server.libraryInfo();
  if (!info.ok) return info;
  if (isKnownOlder(info.value.calibreVersion, METADATA_LOOKUP_SINCE)) {
    return err({ code: "calibre_too_old", retryable: false, url: settings.serverUrl, needed: METADATA_LOOKUP_SINCE });
  }
  const bookId = await libraries.bookId(libraryId, ref);
  if (!bookId.ok) return bookId;
  const book = await server.book(libraryId, bookId.value);
  if (!book.ok) return book;
  return book.value ? ok(book.value) : err({ code: "book_not_found", id: String(ref), libraryId });
}

/** The keys to look the Book up by, the surest first, and why its text gave no ISBN. */
async function keysOf(
  { server, extractor, clock }: LookupMetadataPorts,
  { libraryId, book }: Target,
  signal: AbortSignal | undefined,
): Promise<Result<{ keys: LookupKey[]; noIsbn: NoIsbnReason | null }, ConversionAborted>> {
  const withTitle = (keys: LookupKey[]) => [...keys, ...asList(usableTitleKey(book))];
  const stored = storedIsbnKey(book);
  if (stored) return ok({ keys: withTitle([stored]), noIsbn: null });
  const scan = await scanBookForIsbns(book.formats, {
    download: (format) =>
      server.formatFile({ libraryId, bookId: book.id, format }, { endsAt: clock.now() + SIDE_DOWNLOAD_MS, signal }),
    extract: (format, bytes) => extractor.extract({ format, bytes }, signal, ISBN_SCAN_BOUND),
  });
  if (!scan.ok) {
    if (scan.error.code === "conversion_aborted") return err(scan.error);
    // a file that cannot be read still leaves the title to look up by
    return ok({ keys: asList(deSluggedTitleKey(book)), noIsbn: null });
  }
  const { candidates, none } = scan.value;
  if (candidates.length === 0) return ok({ keys: asList(deSluggedTitleKey(book)), noIsbn: none });
  // an ISBN-10 and the ISBN-13 it converts to are one key
  const byName = new Map(candidates.map(({ isbn }) => isbnKey(isbn)).map((key) => [key.name, key]));
  return ok({ keys: withTitle([...byName.values()]), noIsbn: null });
}

const asList = (key: LookupKey | undefined): LookupKey[] => (key ? [key] : []);

/** Looks the Book up by each key until a result's title fits the Book's, or the call is out of time. */
async function tryKeys(
  { server, clock }: LookupMetadataPorts,
  { libraryId, book, startedAt }: Target,
  { keys, signal }: { keys: LookupKey[]; signal: AbortSignal | undefined },
): Promise<Result<Trial, ContentServerError>> {
  const trial: Trial = { tried: [], warnings: [] };
  for (const [i, key] of keys.entries()) {
    // the title is only for ISBNs that found nothing at all (calibre-mcp #593)
    if (signal?.aborted || (trial.best && key.by === "title")) break;
    if (i > 0 && clock.now() - startedAt >= LOOKUP_START_MS) {
      const left = keys.slice(i).filter(({ by }) => !trial.best || by === "isbn");
      trial.warnings.push(`out of time; not tried: ${left.map(({ name }) => quotable(name)).join(", ")}`);
      break;
    }
    trial.tried.push(key.name);
    const lookup = await server.lookupMetadata(libraryId, book.id, key.query);
    if (!lookup.ok) {
      // a result already in hand cost tens of seconds: keep it
      if (!trial.best) return lookup;
      trial.warnings.push(`the lookup by ${quotable(key.name)} failed: ${describeLookupError(lookup.error)}`);
      break;
    }
    const chosen = chooseCandidate(book, lookup.value.candidates);
    if (chosen && (chosen.agrees || !trial.best)) {
      trial.best = { key, ...chosen, ignoredFields: lookup.value.ignoredFields };
    }
    if (chosen?.agrees) break;
  }
  return ok(trial);
}

type TrialReport = Pick<LookupReport, "outcome" | "key" | "tried" | "found" | "proposal" | "warnings">;

/** What the trial comes to for the Book. */
function reportOf(book: Book, { tried, best, warnings }: Trial): TrialReport {
  if (!best) {
    const outcome = tried.length === 0 ? "no_lookup_key" : "not_found";
    return { outcome, key: null, tried, found: null, proposal: null, warnings };
  }
  const { key, candidate, ignoredFields } = best;
  const { warnings: doubts, ...proposal } = buildProposal(book, withKeyIsbn(candidate, key), ignoredFields);
  const missed =
    key.by === "title" && tried.length > 1 ? [`${tried.slice(0, -1).join(", ")} found nothing; matched by title`] : [];
  return {
    outcome: proposal.fields.length === 0 ? "nothing_to_propose" : "proposal",
    key: key.name,
    tried,
    found: foundMetadata(candidate),
    proposal: proposal.fields.length === 0 ? null : proposal,
    warnings: [...doubts, ...missed, ...key.warnings, ...warnings],
  };
}

/** Binds lookupMetadata to its ports; the Curation module calls it through provideOverPorts. */
export const createLookupMetadata =
  (ports: LookupMetadataPorts): LookupMetadata =>
  (request) =>
    lookupMetadata(ports, request);

/** The bound use-case the tool injects. */
export type LookupMetadata = (request: LookupMetadataRequest) => Promise<Result<LookupReport, LookupMetadataError>>;

/** DI token for {@link LookupMetadata}. */
export const LOOKUP_METADATA = Symbol("LookupMetadata");

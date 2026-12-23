// The Library part of FakeContentServer: which Libraries it serves, their Book counts, custom columns,
// search terms and Write access probe (ADR-0046).
import type { ContentServerError } from "../../../src/domain/content-server/content-server-error.js";
import { probeFailed, type WriteAccess } from "../../../src/domain/content-server/write-access.js";
import { STANDARD_SEARCH_TERMS } from "../../../src/domain/book/search-hints.js";
import { err, ok } from "../../../src/domain/kernel/result.js";
import type { NamedDefinition, NamedSearches, UnknownNamedSearch } from "../../../src/domain/library/named-searches.js";
import { FakeContentServerState, type FakeStateOptions } from "./state.js";

/** The options of the Library part. */
export interface LibraryOptions extends FakeStateOptions {
  /** Book count per Library ID; a Library not named here holds none. */
  bookCounts?: Record<string, number>;
  /**
   * The Saved searches per Library ID, A to Z: their names (#498), or each name with its expression
   * (#499). A Library not named here has none.
   */
  savedSearches?: Record<string, NamedOption>;
  /** The Virtual libraries per Library ID, in Calibre's order, as `savedSearches` gives them. */
  virtualLibraries?: Record<string, NamedOption>;
}

/** Names alone, for a test no expression matters to, or each name with its expression. */
type NamedOption = string[] | Record<string, string>;

/** The definitions of an option; a name alone gets the empty expression. */
const definitionsOf = (named: NamedOption): NamedDefinition[] =>
  Array.isArray(named)
    ? named.map((name) => ({ name, expression: "" }))
    : Object.entries(named).map(([name, expression]) => ({ name, expression }));

const definitionsByLibrary = (option: Record<string, NamedOption> = {}): Map<string, NamedDefinition[]> =>
  new Map(Object.entries(option).map(([libraryId, named]) => [libraryId, definitionsOf(named)]));

/** A `search:` or `vl:` term with a quoted or a one-word name, outside quotes. */
const NAMED_TERM = /(?<![\w:"@])(search|vl):(?:"([^"]*)"|([^\s()"]+))/g;

/** `libraryInfo`, `ftsEnabled`, `bookCount`, `customColumns`, `searchTerms`, `namedSearches` and `writeAccess`. */
export class LibraryPart extends FakeContentServerState {
  readonly #counts: Map<string, number>;
  /** The Saved searches and Virtual libraries of each Library; the write part changes the first. */
  protected readonly definitions: Record<keyof NamedSearches, Map<string, NamedDefinition[]>>;
  readonly #nameFailures: Record<keyof NamedSearches, Set<string>> = {
    savedSearches: new Set(),
    virtualLibraries: new Set(),
  };
  readonly #countFailures = new Map<string, ContentServerError>();
  readonly #columnFailures = new Map<string, ContentServerError>();
  #ftsFailure: ContentServerError | undefined;
  #searchTermsFailure: ContentServerError | undefined;
  /** Every `searchTerms` call, as its Library ID, in order. */
  readonly searchTermCalls: string[] = [];
  /** The Library ID of every read of the Saved search and Virtual library names, in order. */
  readonly namedSearchReads: string[] = [];
  /** The Library ID of every Write access probe, in order. */
  readonly writeAccessProbes: string[] = [];

  constructor(options: LibraryOptions = {}) {
    super(options);
    this.#counts = new Map(Object.entries(options.bookCounts ?? {}));
    this.definitions = {
      savedSearches: definitionsByLibrary(options.savedSearches),
      virtualLibraries: definitionsByLibrary(options.virtualLibraries),
    };
  }

  /** Make only `ftsEnabled` fail, to see how a use-case copes with one broken call. */
  failFtsWith(error: ContentServerError): void {
    this.#ftsFailure = error;
  }

  /** Make only `bookCount` of one Library fail. */
  failBookCountWith(libraryId: string, error: ContentServerError): void {
    this.#countFailures.set(libraryId, error);
  }

  /** Make only `customColumns` of one Library fail, while its Book count still answers. */
  failCustomColumnsWith(libraryId: string, error: ContentServerError): void {
    this.#columnFailures.set(libraryId, error);
  }

  /** Make `searchTerms` fail, while searches still answer. */
  failSearchTermsWith(error: ContentServerError): void {
    this.#searchTermsFailure = error;
  }

  /** Make the names of one kind in one Library unreadable, while its Book count still answers. */
  failNamesOf(kind: keyof NamedSearches, libraryId: string): void {
    this.#nameFailures[kind].add(libraryId);
  }

  override recover(): void {
    super.recover();
    this.#ftsFailure = undefined;
    this.#countFailures.clear();
    this.#columnFailures.clear();
    this.#nameFailures.savedSearches.clear();
    this.#nameFailures.virtualLibraries.clear();
  }

  libraryInfo() {
    return Promise.resolve(this.failure ? err(this.failure) : ok(structuredClone(this.info)));
  }

  ftsEnabled(libraryId: string) {
    const failure = this.failure ?? this.#ftsFailure;
    if (failure) return Promise.resolve(err(failure));
    if (!this.serves(libraryId)) return Promise.resolve(this.notFound());
    return Promise.resolve(ok(this.ftsLibraryIds.has(libraryId)));
  }

  bookCount(libraryId: string) {
    const failure = this.failure ?? this.#countFailures.get(libraryId);
    if (failure) return Promise.resolve(err(failure));
    if (!this.serves(libraryId)) return Promise.resolve(this.notFound());
    return Promise.resolve(ok(this.#counts.get(libraryId) ?? 0));
  }

  customColumns(libraryId: string) {
    const failure = this.failure ?? this.#columnFailures.get(libraryId);
    if (failure) return Promise.resolve(err(failure));
    if (!this.serves(libraryId)) return Promise.resolve(this.notFound());
    return Promise.resolve(ok(structuredClone(this.columns.get(libraryId) ?? [])));
  }

  searchTerms(libraryId: string) {
    this.searchTermCalls.push(libraryId);
    const failure = this.failure ?? this.#searchTermsFailure;
    if (failure) return Promise.resolve(err(failure));
    if (!this.serves(libraryId)) return Promise.resolve(this.notFound());
    const columns = this.columns.get(libraryId) ?? [];
    // Calibre also lets a search name a series column's index.
    const custom = columns.flatMap(({ key, datatype }) => (datatype === "series" ? [key, `${key}_index`] : [key]));
    return Promise.resolve(ok([...STANDARD_SEARCH_TERMS, ...custom]));
  }

  namedSearches(libraryId: string): Promise<NamedSearches> {
    return Promise.resolve(this.#readNames(libraryId));
  }

  /**
   * Calibre's refusal of an expression with a `search:` or `vl:` term that names none the Library has,
   * undefined when every one is there; `unknownName` explains it when the names can be read (#498). It
   * reads the plain forms only (`search:"=Rust"`, `vl:Craft`), as #497 recorded them: `search:` ignores
   * case and one `=`, `vl:` neither.
   */
  protected refusedName(libraryId: string, query: string): { unknownName: UnknownNamedSearch | undefined } | undefined {
    for (const [term, field = "", quoted, bare = ""] of query.matchAll(NAMED_TERM)) {
      const kind = field === "vl" ? "virtualLibraries" : "savedSearches";
      const held = this.#namesOf(kind, libraryId);
      const name = quoted ?? bare;
      const wanted = name.replace(/^=/, "").toLowerCase();
      const found = kind === "virtualLibraries" ? held.includes(name) : held.some((n) => n.toLowerCase() === wanted);
      if (found) continue;
      const names = this.#readNames(libraryId)[kind];
      return { unknownName: names === "unknown" ? undefined : { kind, term, names } };
    }
    return undefined;
  }

  #namesOf(kind: keyof NamedSearches, libraryId: string): string[] {
    return (this.definitions[kind].get(libraryId) ?? []).map(({ name }) => name);
  }

  #readNames(libraryId: string): NamedSearches {
    this.namedSearchReads.push(libraryId);
    const namesOf = (kind: keyof NamedSearches): string[] | "unknown" =>
      this.failure || !this.serves(libraryId) || this.#nameFailures[kind].has(libraryId)
        ? "unknown"
        : this.#namesOf(kind, libraryId);
    return { savedSearches: namesOf("savedSearches"), virtualLibraries: namesOf("virtualLibraries") };
  }

  writeAccess(libraryId: string): Promise<WriteAccess> {
    this.writeAccessProbes.push(libraryId);
    return Promise.resolve(this.failure ? probeFailed(this.failure) : { ...this.accessProbe });
  }
}

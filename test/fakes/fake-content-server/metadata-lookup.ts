// The Metadata lookup part of FakeContentServer: what Calibre's metadata sources find for a Book (ADR-0046).
import { isDeepStrictEqual } from "node:util";
import { isKnownOlder } from "../../../src/domain/content-server/calibre-version.js";
import type { ContentServerError } from "../../../src/domain/content-server/content-server-error.js";
import {
  METADATA_LOOKUP_SINCE,
  type LookupQuery,
  type MetadataLookup,
} from "../../../src/domain/curation/metadata-lookup.js";
import { err, ok, type Result } from "../../../src/domain/kernel/result.js";
import { CategoriesPart, type CategoriesOptions } from "./categories.js";
import { mapOf } from "./state.js";

/** One metadata lookup the fake answers (#457): the Book, the query exactly as sent, and what it finds. */
export interface FakeLookup {
  bookId: number;
  query: LookupQuery;
  found: MetadataLookup;
}

/** The options of the Metadata lookup part. */
export interface MetadataLookupOptions extends CategoriesOptions {
  /**
   * What Calibre's metadata sources find per Library ID (#457), each for one Book and query. A lookup
   * not named here finds nothing.
   */
  lookups?: Record<string, FakeLookup[]>;
}

/** `lookupMetadata`. */
export class MetadataLookupPart extends CategoriesPart {
  readonly #lookups: Map<string, FakeLookup[]>;

  constructor(options: MetadataLookupOptions = {}) {
    super(options);
    this.#lookups = mapOf(options.lookups);
  }

  lookupMetadata(
    libraryId: string,
    bookId: number,
    query: LookupQuery,
  ): Promise<Result<MetadataLookup, ContentServerError>> {
    return Promise.resolve(this.#refuseLookup(libraryId, bookId) ?? ok(this.#lookedUp(libraryId, bookId, query)));
  }

  /**
   * What Calibre answers before its sources run (#457): no route before 9.19, 404 for a Library it
   * does not serve, 403 without write access, 404 for a Book the Library lacks.
   */
  #refuseLookup(libraryId: string, bookId: number) {
    if (this.failure) return err(this.failure);
    if (isKnownOlder(this.info.calibreVersion, METADATA_LOOKUP_SINCE)) {
      return err<ContentServerError>({
        code: "calibre_too_old",
        retryable: false,
        url: this.url,
        needed: METADATA_LOOKUP_SINCE,
      });
    }
    if (!this.serves(libraryId)) return this.notFound();
    const denied = this.writeAccessDenied();
    if (denied) return denied;
    const held = this.books.get(libraryId) ?? [];
    return held.some((book) => book.id === bookId) ? undefined : this.notFound();
  }

  /** What the sources find for the Book and query, exactly as given; nothing for a lookup not named. */
  #lookedUp(libraryId: string, bookId: number, query: LookupQuery): MetadataLookup {
    const named = (this.#lookups.get(libraryId) ?? []).find(
      (lookup) => lookup.bookId === bookId && isDeepStrictEqual(lookup.query, query),
    );
    return named ? structuredClone(named.found) : { candidates: [], ignoredFields: [] };
  }
}

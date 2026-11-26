// In-memory ContentServer for use-case tests (ADR-0014). Built from the builders in builders.ts;
// the contract suite in test/contracts/ keeps it behaving like the real adapter over the replay
// server, so a use-case test cannot pass on behaviour Calibre does not have (ADR-0015).
import type { ContentServer } from "../../src/app/ports.js";
import type { ContentServerError } from "../../src/domain/content-server-error.js";
import type { LibraryInfo } from "../../src/domain/library.js";
import { err, ok } from "../../src/domain/result.js";
import { aLibraryInfo } from "./builders.js";

export interface FakeContentServerOptions {
  info?: Partial<LibraryInfo>;
  /** Library IDs with Calibre full-text search enabled. */
  ftsLibraryIds?: string[];
  /** The URL errors carry, as the adapter does. */
  url?: string;
}

export class FakeContentServer implements ContentServer {
  readonly #info: LibraryInfo;
  readonly #fts: Set<string>;
  readonly #url: string;
  #failure: ContentServerError | undefined;
  #ftsFailure: ContentServerError | undefined;

  constructor(options: FakeContentServerOptions = {}) {
    this.#info = aLibraryInfo(options.info);
    this.#fts = new Set(options.ftsLibraryIds ?? []);
    this.#url = options.url ?? "http://localhost:8080";
  }

  /** Make every call fail with this error until `recover()`. */
  failWith(error: ContentServerError): void {
    this.#failure = error;
  }

  /** Make only `ftsEnabled` fail, to see how a use-case copes with one broken call. */
  failFtsWith(error: ContentServerError): void {
    this.#ftsFailure = error;
  }

  recover(): void {
    this.#failure = undefined;
    this.#ftsFailure = undefined;
  }

  libraryInfo() {
    return Promise.resolve(this.#failure ? err(this.#failure) : ok(structuredClone(this.#info)));
  }

  ftsEnabled(libraryId: string) {
    const failure = this.#failure ?? this.#ftsFailure;
    if (failure) return Promise.resolve(err(failure));
    if (!this.#info.libraries.some((l) => l.id === libraryId)) {
      return Promise.resolve(
        err<ContentServerError>({ code: "bad_response", retryable: false, url: this.#url, status: 404 }),
      );
    }
    return Promise.resolve(ok(this.#fts.has(libraryId)));
  }
}

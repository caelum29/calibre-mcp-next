// Shared core (ADR-0019): the ports every Slice uses, bound to their adapters. Exports only DI
// tokens, never a use-case or a tool, so a Slice module depends on ports and on nothing in another Slice.
import { Injectable, Module, type BeforeApplicationShutdown } from "@nestjs/common";
import { createContentServer } from "./adapters/content-server/content-server.js";
import { createDataDir } from "./adapters/storage/data-dir.js";
import { createCryptoNonceSource } from "./adapters/runtime/crypto-nonce.js";
import { loadSettings } from "./adapters/runtime/env-settings.js";
import { createFileTextCache } from "./adapters/storage/file-text-cache.js";
import { createLocalOutlineSourceReader } from "./adapters/converters/local-outline-source-reader.js";
import { createLocalTextExtractor, findConverters } from "./adapters/converters/local-text-extractor.js";
import { findBinary } from "./adapters/converters/find-binary.js";
import { processLog } from "./adapters/log/jsonl-log.js";
import { createNodeRuntime } from "./adapters/runtime/node-runtime.js";
import { createSnowballStemmer } from "./adapters/matching/snowball-stemmer.js";
import { createVmRegexScanner } from "./adapters/matching/vm-regex-scanner.js";
import { createBookTextSource } from "./app/book-text.js";
import { createLibraryResolver } from "./app/library-resolver.js";
import { provideOverPorts } from "./provide-over-ports.js";
import { BOOK_TEXT_SOURCE } from "./app/ports/book-text.js";
import { CONTENT_SERVER } from "./app/ports/content-server.js";
import { LIBRARY_RESOLVER } from "./app/ports/library-resolver.js";
import { OUTLINE_SOURCE_READER, TEXT_EXTRACTOR } from "./app/ports/converters.js";
import { SERVER_LOG, type ServerLog } from "./app/ports/log.js";
import { STEMMER, REGEX_SCANNER } from "./app/ports/matching.js";
import { NONCE_SOURCE, RUNTIME_INFO, SETTINGS, type Settings } from "./app/ports/runtime.js";
import { DATA_DIR, TEXT_CACHE, type DataDir } from "./app/ports/storage.js";

/**
 * One signal for every converter run, aborted when the application shuts down (#150): a converter
 * runs in its own process group, which would outlive the server and keep its event loop busy.
 */
@Injectable()
class ConverterShutdown implements BeforeApplicationShutdown {
  private readonly controller = new AbortController();
  readonly signal = this.controller.signal;

  beforeApplicationShutdown(): void {
    this.controller.abort();
  }
}

/** The ports every Slice shares, bound to their adapters; exports DI tokens only (ADR-0019). */
@Module({
  providers: [
    { provide: RUNTIME_INFO, useValue: createNodeRuntime() },
    { provide: SETTINGS, useFactory: () => loadSettings(process.env) },
    { provide: DATA_DIR, useFactory: () => createDataDir(process.env) },
    { provide: TEXT_CACHE, useFactory: (dataDir: DataDir) => createFileTextCache({ dataDir }), inject: [DATA_DIR] },
    ConverterShutdown,
    {
      provide: TEXT_EXTRACTOR,
      useFactory: ({ signal }: ConverterShutdown) =>
        createLocalTextExtractor({ converters: findConverters(process.env), signal }),
      inject: [ConverterShutdown],
    },
    // Book text is shared by read, outline and search inside a Book, so it is a port here (ADR-0019).
    provideOverPorts(BOOK_TEXT_SOURCE, createBookTextSource, {
      server: CONTENT_SERVER,
      extractor: TEXT_EXTRACTOR,
      reader: OUTLINE_SOURCE_READER,
      cache: TEXT_CACHE,
    }),
    // Read and Write use-cases decide which Library a call means in one place (ADR-0026).
    provideOverPorts(LIBRARY_RESOLVER, createLibraryResolver, { server: CONTENT_SERVER }),
    // Same sink and level as main.ts's logger; the call scope is shared, so both write `tool` and `call`.
    { provide: SERVER_LOG, useFactory: () => processLog(process.env) },
    {
      provide: CONTENT_SERVER,
      useFactory: (settings: Settings, log: ServerLog) => createContentServer(settings, log),
      inject: [SETTINGS, SERVER_LOG],
    },
    { provide: STEMMER, useFactory: createSnowballStemmer },
    { provide: NONCE_SOURCE, useFactory: createCryptoNonceSource },
    { provide: REGEX_SCANNER, useFactory: () => createVmRegexScanner() },
    // pdftohtml ships with poppler, beside pdftotext
    {
      provide: OUTLINE_SOURCE_READER,
      useFactory: ({ signal }: ConverterShutdown) =>
        createLocalOutlineSourceReader({ pdftohtml: findBinary(process.env, "pdftohtml"), signal }),
      inject: [ConverterShutdown],
    },
  ],
  exports: [
    RUNTIME_INFO,
    SETTINGS,
    CONTENT_SERVER,
    SERVER_LOG,
    STEMMER,
    NONCE_SOURCE,
    DATA_DIR,
    BOOK_TEXT_SOURCE,
    LIBRARY_RESOLVER,
    REGEX_SCANNER,
  ],
})
export class CalibreCoreModule {}

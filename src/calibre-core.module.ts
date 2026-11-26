// Shared core (ADR-0019): the ports every Slice uses, bound to their adapters. Exports only DI
// tokens, never a use-case or a tool, so a Slice module depends on ports and on nothing in another Slice.
import { Module } from "@nestjs/common";
import { createContentServer } from "./adapters/content-server.js";
import { createDataDir } from "./adapters/data-dir.js";
import { createCryptoNonceSource } from "./adapters/crypto-nonce.js";
import { loadSettings } from "./adapters/env-settings.js";
import { createFileTextCache } from "./adapters/file-text-cache.js";
import { createLocalOutlineSources } from "./adapters/local-outline-sources.js";
import { createLocalTextExtractor, findConverters } from "./adapters/local-text-extractor.js";
import { findBinary } from "./adapters/find-binary.js";
import { processLog } from "./adapters/jsonl-log.js";
import { createNodeRuntime } from "./adapters/node-runtime.js";
import { createSnowballStemmer } from "./adapters/snowball-stemmer.js";
import { createVmRegexScanner } from "./adapters/vm-regex-scanner.js";
import { createBookTextSource } from "./app/book-text.js";
import {
  BOOK_TEXT_SOURCE,
  CONTENT_SERVER,
  DATA_DIR,
  NONCE_SOURCE,
  OUTLINE_SOURCES,
  RUNTIME_INFO,
  SERVER_LOG,
  SETTINGS,
  STEMMER,
  TEXT_CACHE,
  TEXT_EXTRACTOR,
  type ContentServer,
  type DataDir,
  type ServerLog,
  type Settings,
  type TextCache,
  type TextExtractor,
  REGEX_SCANNER,
} from "./app/ports.js";

/** The ports every Slice shares, bound to their adapters; exports DI tokens only (ADR-0019). */
@Module({
  providers: [
    { provide: RUNTIME_INFO, useValue: createNodeRuntime() },
    { provide: SETTINGS, useFactory: () => loadSettings(process.env) },
    { provide: DATA_DIR, useFactory: () => createDataDir(process.env) },
    { provide: TEXT_CACHE, useFactory: (dataDir: DataDir) => createFileTextCache({ dataDir }), inject: [DATA_DIR] },
    {
      provide: TEXT_EXTRACTOR,
      useFactory: () => createLocalTextExtractor({ converters: findConverters(process.env) }),
    },
    // Book text is shared by read, outline and search inside a Book, so it is a port here (ADR-0019).
    {
      provide: BOOK_TEXT_SOURCE,
      useFactory: (server: ContentServer, extractor: TextExtractor, cache: TextCache) =>
        createBookTextSource({ server, extractor, cache }),
      inject: [CONTENT_SERVER, TEXT_EXTRACTOR, TEXT_CACHE],
    },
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
      provide: OUTLINE_SOURCES,
      useFactory: () => createLocalOutlineSources({ pdftohtml: findBinary(process.env, "pdftohtml") }),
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
    REGEX_SCANNER,
    OUTLINE_SOURCES,
  ],
})
export class CalibreCoreModule {}

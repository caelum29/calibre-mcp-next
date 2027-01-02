// Shared core (ADR-0019): the ports every Slice uses, bound to their adapters. Exports only DI
// tokens, never a use-case or a tool, so a Slice module depends on ports and on nothing in another Slice.
import {
  Global,
  Injectable,
  Module,
  type BeforeApplicationShutdown,
  Inject,
  type DynamicModule,
  type OnApplicationShutdown,
  type Provider,
} from "@nestjs/common";
import { createContentServerPorts, type ContentServerPorts } from "./adapters/content-server/content-server-writes.js";
import { createCryptoNonceSource } from "./adapters/runtime/crypto-nonce.js";
import { createSystemClock } from "./adapters/runtime/system-clock.js";
import { createFileTextCache } from "./adapters/storage/file-text-cache.js";
import { createLocalFigureSourceReader } from "./adapters/converters/local-figure-source-reader.js";
import { createLocalPdfImageReader } from "./adapters/converters/local-pdf-image-reader.js";
import { createSipsImageConverter } from "./adapters/converters/sips-image-converter.js";
import { createLocalOutlineSourceReader } from "./adapters/converters/local-outline-source-reader.js";
import { createLocalTextExtractor, type ConverterPaths } from "./adapters/converters/local-text-extractor.js";
import { createLocalMetadataReader } from "./adapters/converters/local-metadata-reader.js";
import { createConverterLookup } from "./adapters/converters/converter-lookup.js";
import { createIndexFiles } from "./adapters/index-store/index-files.js";
import { createSqliteIndexStore, type SqliteIndexStore } from "./adapters/index-store/sqlite-index-store.js";
import { createLocalFiles } from "./adapters/local-files/local-files.js";
import { createNodeRuntime } from "./adapters/runtime/node-runtime.js";
import { createSnowballStemmer } from "./adapters/matching/snowball-stemmer.js";
import { createVmRegexScanner } from "./adapters/matching/vm-regex-scanner.js";
import { createBookTextSource } from "./app/book-text.js";
import { createCategoryItems } from "./app/category-items.js";
import { createFigureInventorySource } from "./app/figure-inventory.js";
import { createLibraryResolver } from "./app/library-resolver.js";
import { provideOverPorts } from "./provide-over-ports.js";
import { BOOK_TEXT_SOURCE } from "./app/ports/book-text.js";
import { CONTENT_SERVER, CONTENT_SERVER_WRITES } from "./app/ports/content-server.js";
import { CATEGORY_ITEMS } from "./app/ports/category-items.js";
import { LIBRARY_RESOLVER } from "./app/ports/library-resolver.js";
import {
  CONVERTER_LOOKUP,
  FIGURE_SOURCE_READER,
  IMAGE_CONVERTER,
  METADATA_READER,
  OUTLINE_SOURCE_READER,
  PDF_IMAGE_READER,
  TEXT_EXTRACTOR,
} from "./app/ports/converters.js";
import { EMBEDDER } from "./app/ports/embedder.js";
import { FIGURE_INVENTORY_SOURCE } from "./app/ports/figure-inventory.js";
import { BOOK_WRITER, INDEXED_BOOKS } from "./app/ports/index-store.js";
import { LOCAL_FILES } from "./app/ports/local-files.js";
import { SERVER_LOG, type ServerLog } from "./app/ports/log.js";
import { STEMMER, REGEX_SCANNER } from "./app/ports/matching.js";
import {
  BOOK_VIEWER,
  CLOCK,
  NONCE_SOURCE,
  RUNTIME_INFO,
  SETTINGS,
  SIGNER,
  type Clock,
  type Settings,
} from "./app/ports/runtime.js";
import type { LoadedRuntime } from "./load-runtime.js";
import { createCalibreViewer } from "./adapters/runtime/calibre-viewer.js";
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

/** The Index store, private to this module: the ports over it are what others inject. */
const INDEX_STORE = Symbol("IndexStore");

/** Closes the Indexes when the application shuts down, which also frees a Writer's claim of this process. */
@Injectable()
class IndexStoreShutdown implements OnApplicationShutdown {
  constructor(@Inject(INDEX_STORE) private readonly store: SqliteIndexStore) {}

  onApplicationShutdown(): void {
    this.store.close();
  }
}

/** Both Content Server adapters over one transport; private to this module, not a port. */
const CONTENT_SERVER_HTTP = Symbol("ContentServerHttp");

/** Where the local converters are, looked up once per process (#111); private to this module, not a port. */
const CONVERTER_PATHS = Symbol("ConverterPaths");

/**
 * The write port and the ports only Write use-cases read (the add roots, a file's own metadata),
 * bound only with the Write gate on: with it off no write code is built (ADR-0019).
 */
const writeProviders = (settings: Settings): Provider[] =>
  settings.writeEnabled
    ? [
        {
          provide: CONTENT_SERVER_WRITES,
          useFactory: (http: ContentServerPorts) => http.writes,
          inject: [CONTENT_SERVER_HTTP],
        },
        { provide: LOCAL_FILES, useFactory: () => createLocalFiles(settings.addRoots) },
        {
          provide: METADATA_READER,
          useFactory: ({ pdfinfo }: ConverterPaths) => createLocalMetadataReader({ pdfinfo }),
          inject: [CONVERTER_PATHS],
        },
      ]
    : [];

/** The tokens of {@link writeProviders}, exported with them. */
const WRITE_TOKENS = [CONTENT_SERVER_WRITES, LOCAL_FILES, METADATA_READER];

/** Every port of the core, bound to its adapter for these values. */
const coreProviders = ({
  settings,
  log,
  dataDir,
  textCacheBytes,
  converters,
  signer,
  embedder,
}: LoadedRuntime): Provider[] => [
  { provide: RUNTIME_INFO, useValue: createNodeRuntime() },
  // Read once, before the module graph is built: it decides whether the Write module joins (ADR-0009).
  { provide: SETTINGS, useValue: settings },
  { provide: DATA_DIR, useValue: dataDir },
  {
    provide: TEXT_CACHE,
    useFactory: (dataDir: DataDir) => createFileTextCache({ dataDir, maxBytes: textCacheBytes }),
    inject: [DATA_DIR],
  },
  ConverterShutdown,
  {
    provide: TEXT_EXTRACTOR,
    useFactory: (converters: ConverterPaths, { signal }: ConverterShutdown) =>
      createLocalTextExtractor({ converters, signal }),
    inject: [CONVERTER_PATHS, ConverterShutdown],
  },
  // calibre_status names the very paths the extractor and the Outline source reader run (ADR-0004, #111).
  { provide: CONVERTER_PATHS, useValue: converters },
  { provide: CONVERTER_LOOKUP, useFactory: createConverterLookup, inject: [CONVERTER_PATHS] },
  // Book text is shared by read, outline and search inside a Book, so it is a port here (ADR-0019).
  provideOverPorts(BOOK_TEXT_SOURCE, createBookTextSource, {
    server: CONTENT_SERVER,
    extractor: TEXT_EXTRACTOR,
    reader: OUTLINE_SOURCE_READER,
    figures: FIGURE_SOURCE_READER,
    cache: TEXT_CACHE,
    clock: CLOCK,
  }),
  // The Figures of a Book text, for every Slice that names them (ADR-0058).
  provideOverPorts(FIGURE_INVENTORY_SOURCE, createFigureInventorySource, {
    texts: BOOK_TEXT_SOURCE,
    server: CONTENT_SERVER,
    figures: FIGURE_SOURCE_READER,
    cache: TEXT_CACHE,
    clock: CLOCK,
  }),
  { provide: EMBEDDER, useValue: embedder },
  // One store for every port over the Indexes: they share its connections and vectors (ADR-0062).
  {
    provide: INDEX_STORE,
    useFactory: (dataDir: DataDir, clock: Clock) =>
      createSqliteIndexStore({
        files: createIndexFiles({ dataDir: dataDir.root(), embedder: embedder.description }),
        clock,
      }),
    inject: [DATA_DIR, CLOCK],
  },
  IndexStoreShutdown,
  { provide: BOOK_WRITER, useExisting: INDEX_STORE },
  { provide: INDEXED_BOOKS, useExisting: INDEX_STORE },
  // Read and Write use-cases decide which Library a call means in one place (ADR-0026).
  provideOverPorts(LIBRARY_RESOLVER, createLibraryResolver, { server: CONTENT_SERVER, settings: SETTINGS }),
  // Both update tools and the Category item tools find an item's Library spelling in one place (ADR-0039).
  provideOverPorts(CATEGORY_ITEMS, createCategoryItems, { server: CONTENT_SERVER }),
  // The logger main.ts gives Nest: one per process (ADR-0020).
  { provide: SERVER_LOG, useValue: log },
  // One transport for the read and the write port, so they share one login (ADR-0025).
  {
    provide: CONTENT_SERVER_HTTP,
    useFactory: (log: ServerLog) => createContentServerPorts(settings, log),
    inject: [SERVER_LOG],
  },
  { provide: CONTENT_SERVER, useFactory: (http: ContentServerPorts) => http.server, inject: [CONTENT_SERVER_HTTP] },
  { provide: STEMMER, useFactory: createSnowballStemmer },
  { provide: NONCE_SOURCE, useFactory: createCryptoNonceSource },
  // One key per Data directory, so every server process verifies the others' Confirmations (ADR-0019).
  { provide: SIGNER, useValue: signer },
  { provide: CLOCK, useFactory: createSystemClock },
  // the Widgets' Open button: the Calibre viewer this computer has (#24)
  { provide: BOOK_VIEWER, useFactory: () => createCalibreViewer() },
  { provide: REGEX_SCANNER, useFactory: () => createVmRegexScanner() },
  // pdftohtml ships with poppler, beside pdftotext
  {
    provide: OUTLINE_SOURCE_READER,
    useFactory: ({ pdftohtml }: ConverterPaths, { signal }: ConverterShutdown) =>
      createLocalOutlineSourceReader({ pdftohtml, signal }),
    inject: [CONVERTER_PATHS, ConverterShutdown],
  },
  {
    provide: FIGURE_SOURCE_READER,
    useFactory: (converters: ConverterPaths, { signal }: ConverterShutdown) =>
      createLocalFigureSourceReader({ converters, signal }),
    inject: [CONVERTER_PATHS, ConverterShutdown],
  },
  {
    provide: PDF_IMAGE_READER,
    useFactory: (converters: ConverterPaths, { signal }: ConverterShutdown) =>
      createLocalPdfImageReader({ converters, signal }),
    inject: [CONVERTER_PATHS, ConverterShutdown],
  },
  // macOS only: elsewhere the lookup finds no sips, and a request for images says so (ADR-0058)
  {
    provide: IMAGE_CONVERTER,
    useFactory: ({ sips }: ConverterPaths, { signal }: ConverterShutdown) => createSipsImageConverter({ sips, signal }),
    inject: [CONVERTER_PATHS, ConverterShutdown],
  },
  ...writeProviders(settings),
];

/**
 * The ports every Slice shares, bound to their adapters; exports DI tokens only (ADR-0019). Global,
 * so the Slice modules inject its tokens without importing it: AppModule registers it once, with the
 * values it was given.
 */
@Global()
@Module({})
export class CalibreCoreModule {
  /** The core over the values main.ts loaded. */
  static forRoot(runtime: LoadedRuntime): DynamicModule {
    return {
      module: CalibreCoreModule,
      providers: coreProviders(runtime),
      exports: [
        RUNTIME_INFO,
        SETTINGS,
        CONTENT_SERVER,
        SERVER_LOG,
        STEMMER,
        NONCE_SOURCE,
        SIGNER,
        CLOCK,
        BOOK_VIEWER,
        DATA_DIR,
        BOOK_TEXT_SOURCE,
        FIGURE_INVENTORY_SOURCE,
        PDF_IMAGE_READER,
        IMAGE_CONVERTER,
        LIBRARY_RESOLVER,
        CATEGORY_ITEMS,
        REGEX_SCANNER,
        TEXT_EXTRACTOR,
        CONVERTER_LOOKUP,
        EMBEDDER,
        BOOK_WRITER,
        INDEXED_BOOKS,
        ...(runtime.settings.writeEnabled ? WRITE_TOKENS : []),
      ],
    };
  }
}

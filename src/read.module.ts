// The Read slice (ADR-0019): its tools and their use-cases, over the ports of the global
// CalibreCoreModule. Never imports the Write module. CALIBRE_MCP_TOOLSETS picks which of its tools it
// registers (#178), once for the process.
import { Module, type DynamicModule, type Provider } from "@nestjs/common";
import { BOOK_CARD, createBookCard } from "./app/book-card.js";
import { createGetBookOutline, GET_BOOK_OUTLINE } from "./app/book-outline.js";
import { COVER_BOARD, createCoverBoard } from "./app/cover-board.js";
import { createFindBooks, FIND_BOOKS } from "./app/find-books.js";
import { createGetBook, GET_BOOK } from "./app/get-book.js";
import { createListCategoryItems, LIST_CATEGORY_ITEMS } from "./app/list-category-items.js";
import { createListLibraries, LIST_LIBRARIES } from "./app/list-libraries.js";
import { createOpenInViewer, OPEN_IN_VIEWER } from "./app/open-in-viewer.js";
import { BOOK_TEXT_SOURCE } from "./app/ports/book-text.js";
import { CONTENT_SERVER } from "./app/ports/content-server.js";
import { CONVERTER_LOOKUP } from "./app/ports/converters.js";
import { LIBRARY_RESOLVER } from "./app/ports/library-resolver.js";
import { SERVER_LOG } from "./app/ports/log.js";
import { REGEX_SCANNER, STEMMER } from "./app/ports/matching.js";
import { BOOK_VIEWER, CLOCK, RUNTIME_INFO, SETTINGS, SIGNER, type Settings } from "./app/ports/runtime.js";
import { createReadBook, READ_BOOK } from "./app/read-book.js";
import { createSearchFullText, SEARCH_FULL_TEXT } from "./app/search-full-text.js";
import { createSearchAnnotations, SEARCH_ANNOTATIONS } from "./app/search-annotations.js";
import { createSearchInBook, SEARCH_IN_BOOK } from "./app/search-in-book.js";
import { createSearchNotes, SEARCH_NOTES } from "./app/search-notes.js";
import { createGetStatus, GET_STATUS } from "./app/status.js";
import { createIssueWidgetHandle, ISSUE_WIDGET_HANDLE } from "./app/issue-widget-handle.js";
import { createReaderBytes, READER_BYTES } from "./app/reader-bytes.js";
import { createReaderData, READER_DATA } from "./app/reader-data.js";
import { createShowBook, SHOW_BOOK } from "./app/show-book.js";
import { provideOverPorts } from "./provide-over-ports.js";
import { readToolProviders } from "./tools/pipeline/registry.js";

/** Each Read use-case bound over its ports (ADR-0021), whichever tools are listed. */
const useCases: Provider[] = [
  provideOverPorts(GET_STATUS, createGetStatus, {
    server: CONTENT_SERVER,
    settings: SETTINGS,
    runtime: RUNTIME_INFO,
    log: SERVER_LOG,
    converters: CONVERTER_LOOKUP,
  }),
  provideOverPorts(LIST_LIBRARIES, createListLibraries, { server: CONTENT_SERVER }),
  provideOverPorts(FIND_BOOKS, createFindBooks, { server: CONTENT_SERVER, libraries: LIBRARY_RESOLVER }),
  provideOverPorts(GET_BOOK, createGetBook, {
    server: CONTENT_SERVER,
    libraries: LIBRARY_RESOLVER,
    settings: SETTINGS,
  }),
  provideOverPorts(READ_BOOK, createReadBook, { libraries: LIBRARY_RESOLVER, texts: BOOK_TEXT_SOURCE }),
  provideOverPorts(GET_BOOK_OUTLINE, createGetBookOutline, { libraries: LIBRARY_RESOLVER, texts: BOOK_TEXT_SOURCE }),
  provideOverPorts(SEARCH_FULL_TEXT, createSearchFullText, {
    server: CONTENT_SERVER,
    libraries: LIBRARY_RESOLVER,
    stemmer: STEMMER,
    clock: CLOCK,
  }),
  provideOverPorts(SEARCH_IN_BOOK, createSearchInBook, {
    libraries: LIBRARY_RESOLVER,
    texts: BOOK_TEXT_SOURCE,
    scanner: REGEX_SCANNER,
  }),
  provideOverPorts(SEARCH_ANNOTATIONS, createSearchAnnotations, {
    server: CONTENT_SERVER,
    libraries: LIBRARY_RESOLVER,
  }),
  provideOverPorts(SEARCH_NOTES, createSearchNotes, {
    server: CONTENT_SERVER,
    libraries: LIBRARY_RESOLVER,
    settings: SETTINGS,
  }),
  provideOverPorts(LIST_CATEGORY_ITEMS, createListCategoryItems, {
    server: CONTENT_SERVER,
    libraries: LIBRARY_RESOLVER,
    scanner: REGEX_SCANNER,
  }),
  // The Widgets (ADR-0012): handles signed through the Signer every process on the Data directory shares.
  provideOverPorts(ISSUE_WIDGET_HANDLE, createIssueWidgetHandle, { signer: SIGNER }),
  provideOverPorts(COVER_BOARD, createCoverBoard, {
    server: CONTENT_SERVER,
    libraries: LIBRARY_RESOLVER,
    signer: SIGNER,
    settings: SETTINGS,
  }),
  provideOverPorts(OPEN_IN_VIEWER, createOpenInViewer, {
    server: CONTENT_SERVER,
    libraries: LIBRARY_RESOLVER,
    viewer: BOOK_VIEWER,
  }),
  provideOverPorts(BOOK_CARD, createBookCard, {
    server: CONTENT_SERVER,
    libraries: LIBRARY_RESOLVER,
    signer: SIGNER,
    settings: SETTINGS,
  }),
  // The Reader (ADR-0051): its Handle names the file's version, which every chunk is checked against.
  provideOverPorts(SHOW_BOOK, createShowBook, {
    server: CONTENT_SERVER,
    libraries: LIBRARY_RESOLVER,
    texts: BOOK_TEXT_SOURCE,
    signer: SIGNER,
  }),
  provideOverPorts(READER_BYTES, createReaderBytes, { server: CONTENT_SERVER, signer: SIGNER }),
  provideOverPorts(READER_DATA, createReaderData, { server: CONTENT_SERVER, texts: BOOK_TEXT_SOURCE, signer: SIGNER }),
];

/**
 * The Read Slice: each Read use-case bound over its ports (ADR-0021), and the tools that inject
 * them. It imports no CalibreCoreModule: AppModule registers that once, global, with the settings.
 */
@Module({})
export class ReadModule {
  /** The Read Slice with the tools of the Toolsets these settings turn on (#178). */
  static forRoot(settings: Pick<Settings, "toolsets">): DynamicModule {
    return { module: ReadModule, providers: [...useCases, ...readToolProviders(settings.toolsets)] };
  }
}

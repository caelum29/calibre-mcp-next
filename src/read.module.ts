// The Read slice (ADR-0019): its tools and their use-cases, over the ports of the global
// CalibreCoreModule. Never imports the Write module.
import { Module } from "@nestjs/common";
import { createGetBookOutline, GET_BOOK_OUTLINE } from "./app/book-outline.js";
import { createFindBooks, FIND_BOOKS } from "./app/find-books.js";
import { createGetBook, GET_BOOK } from "./app/get-book.js";
import { createListLibraries, LIST_LIBRARIES } from "./app/list-libraries.js";
import { BOOK_TEXT_SOURCE } from "./app/ports/book-text.js";
import { CONTENT_SERVER } from "./app/ports/content-server.js";
import { LIBRARY_RESOLVER } from "./app/ports/library-resolver.js";
import { SERVER_LOG } from "./app/ports/log.js";
import { REGEX_SCANNER, STEMMER } from "./app/ports/matching.js";
import { RUNTIME_INFO, SETTINGS } from "./app/ports/runtime.js";
import { createReadBook, READ_BOOK } from "./app/read-book.js";
import { createSearchFullText, SEARCH_FULL_TEXT } from "./app/search-full-text.js";
import { createSearchInBook, SEARCH_IN_BOOK } from "./app/search-in-book.js";
import { createGetStatus, GET_STATUS } from "./app/status.js";
import { provideOverPorts } from "./provide-over-ports.js";
import { toolProviders } from "./tools/pipeline/registry.js";

// No import of CalibreCoreModule: AppModule registers it once, global, with the settings (ADR-0009).
/** The Read Slice: each Read use-case bound over its ports (ADR-0021), and the tools that inject them. */
@Module({
  providers: [
    provideOverPorts(GET_STATUS, createGetStatus, {
      server: CONTENT_SERVER,
      settings: SETTINGS,
      runtime: RUNTIME_INFO,
      log: SERVER_LOG,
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
    }),
    provideOverPorts(SEARCH_IN_BOOK, createSearchInBook, {
      libraries: LIBRARY_RESOLVER,
      texts: BOOK_TEXT_SOURCE,
      scanner: REGEX_SCANNER,
    }),
    ...toolProviders,
  ],
})
export class ReadModule {}

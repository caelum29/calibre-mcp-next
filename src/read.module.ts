// The Read slice (ADR-0019): its tools and their use-cases. Never imports the Write module.
import { Module } from "@nestjs/common";
import { createGetBookOutline, GET_BOOK_OUTLINE } from "./app/book-outline.js";
import { createFindBooks, FIND_BOOKS } from "./app/find-books.js";
import { createGetBook, GET_BOOK } from "./app/get-book.js";
import { createListLibraries, LIST_LIBRARIES } from "./app/list-libraries.js";
import { BOOK_TEXT_SOURCE } from "./app/ports/book-text.js";
import { CONTENT_SERVER } from "./app/ports/content-server.js";
import { OUTLINE_SOURCES } from "./app/ports/converters.js";
import { SERVER_LOG } from "./app/ports/log.js";
import { REGEX_SCANNER, STEMMER } from "./app/ports/matching.js";
import { RUNTIME_INFO, SETTINGS } from "./app/ports/runtime.js";
import { createReadBook, READ_BOOK } from "./app/read-book.js";
import { createSearchFullText, SEARCH_FULL_TEXT } from "./app/search-full-text.js";
import { createSearchInBook, SEARCH_IN_BOOK } from "./app/search-in-book.js";
import { createGetStatus, GET_STATUS } from "./app/status.js";
import { CalibreCoreModule } from "./calibre-core.module.js";
import { provideOverPorts } from "./provide-over-ports.js";
import { toolProviders } from "./tools/pipeline/registry.js";

/** The Read Slice: each Read use-case bound over its ports (ADR-0021), and the tools that inject them. */
@Module({
  imports: [CalibreCoreModule],
  providers: [
    provideOverPorts(GET_STATUS, createGetStatus, {
      server: CONTENT_SERVER,
      settings: SETTINGS,
      runtime: RUNTIME_INFO,
      log: SERVER_LOG,
    }),
    provideOverPorts(LIST_LIBRARIES, createListLibraries, { server: CONTENT_SERVER }),
    provideOverPorts(FIND_BOOKS, createFindBooks, { server: CONTENT_SERVER }),
    provideOverPorts(GET_BOOK, createGetBook, { server: CONTENT_SERVER, settings: SETTINGS }),
    provideOverPorts(READ_BOOK, createReadBook, { server: CONTENT_SERVER, texts: BOOK_TEXT_SOURCE }),
    provideOverPorts(GET_BOOK_OUTLINE, createGetBookOutline, {
      server: CONTENT_SERVER,
      texts: BOOK_TEXT_SOURCE,
      sources: OUTLINE_SOURCES,
    }),
    provideOverPorts(SEARCH_FULL_TEXT, createSearchFullText, { server: CONTENT_SERVER, stemmer: STEMMER }),
    provideOverPorts(SEARCH_IN_BOOK, createSearchInBook, {
      server: CONTENT_SERVER,
      texts: BOOK_TEXT_SOURCE,
      scanner: REGEX_SCANNER,
    }),
    ...toolProviders,
  ],
})
export class ReadModule {}

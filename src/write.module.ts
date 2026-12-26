// The Write slice (ADR-0019): its tools and their use-cases. AppModule imports it only with the Write
// gate on (ADR-0009), so with the gate off no write tool is listed and no write code is built. Never
// imports the Read module.
import { Module } from "@nestjs/common";
import { ADD_BOOKS, createAddBooks } from "./app/add-books.js";
import { CHANGE_CATEGORY_ITEM, createChangeCategoryItem } from "./app/change-category-item.js";
import { createManageSavedSearches, MANAGE_SAVED_SEARCHES } from "./app/manage-saved-searches.js";
import { createManageVirtualLibraries, MANAGE_VIRTUAL_LIBRARIES } from "./app/manage-virtual-libraries.js";
import { createMergeBooks, MERGE_BOOKS } from "./app/merge-books.js";
import { CONTENT_SERVER, CONTENT_SERVER_WRITES } from "./app/ports/content-server.js";
import { METADATA_READER, TEXT_EXTRACTOR } from "./app/ports/converters.js";
import { LIBRARY_RESOLVER } from "./app/ports/library-resolver.js";
import { LOCAL_FILES } from "./app/ports/local-files.js";
import { createRemoveBooks, REMOVE_BOOKS } from "./app/remove-books.js";
import { CLOCK, SETTINGS, SIGNER } from "./app/ports/runtime.js";
import { createUpdateBook, UPDATE_BOOK } from "./app/update-book.js";
import { CATEGORY_ITEMS } from "./app/ports/category-items.js";
import { createUpdateBooks, UPDATE_BOOKS } from "./app/update-books.js";
import { provideOverPorts } from "./provide-over-ports.js";
import { writeToolProviders } from "./tools/pipeline/registry.js";

/** The Write Slice: each Write use-case bound over its ports (ADR-0021), and the tools that inject them. */
@Module({
  providers: [
    provideOverPorts(UPDATE_BOOK, createUpdateBook, {
      server: CONTENT_SERVER,
      writes: CONTENT_SERVER_WRITES,
      libraries: LIBRARY_RESOLVER,
      items: CATEGORY_ITEMS,
    }),
    provideOverPorts(ADD_BOOKS, createAddBooks, {
      server: CONTENT_SERVER,
      writes: CONTENT_SERVER_WRITES,
      libraries: LIBRARY_RESOLVER,
      files: LOCAL_FILES,
      extractor: TEXT_EXTRACTOR,
      metadata: METADATA_READER,
      clock: CLOCK,
      signer: SIGNER,
      items: CATEGORY_ITEMS,
    }),
    provideOverPorts(REMOVE_BOOKS, createRemoveBooks, {
      server: CONTENT_SERVER,
      writes: CONTENT_SERVER_WRITES,
      libraries: LIBRARY_RESOLVER,
      signer: SIGNER,
      clock: CLOCK,
      settings: SETTINGS,
    }),
    provideOverPorts(MERGE_BOOKS, createMergeBooks, {
      server: CONTENT_SERVER,
      writes: CONTENT_SERVER_WRITES,
      libraries: LIBRARY_RESOLVER,
      signer: SIGNER,
      clock: CLOCK,
      settings: SETTINGS,
    }),
    provideOverPorts(UPDATE_BOOKS, createUpdateBooks, {
      server: CONTENT_SERVER,
      writes: CONTENT_SERVER_WRITES,
      libraries: LIBRARY_RESOLVER,
      items: CATEGORY_ITEMS,
      signer: SIGNER,
      clock: CLOCK,
      settings: SETTINGS,
    }),
    provideOverPorts(CHANGE_CATEGORY_ITEM, createChangeCategoryItem, {
      server: CONTENT_SERVER,
      writes: CONTENT_SERVER_WRITES,
      libraries: LIBRARY_RESOLVER,
      items: CATEGORY_ITEMS,
      signer: SIGNER,
      clock: CLOCK,
      settings: SETTINGS,
    }),
    provideOverPorts(MANAGE_SAVED_SEARCHES, createManageSavedSearches, {
      server: CONTENT_SERVER,
      writes: CONTENT_SERVER_WRITES,
      libraries: LIBRARY_RESOLVER,
      signer: SIGNER,
      clock: CLOCK,
    }),
    provideOverPorts(MANAGE_VIRTUAL_LIBRARIES, createManageVirtualLibraries, {
      server: CONTENT_SERVER,
      writes: CONTENT_SERVER_WRITES,
      libraries: LIBRARY_RESOLVER,
      signer: SIGNER,
      clock: CLOCK,
    }),
    ...writeToolProviders,
  ],
})
export class WriteModule {}

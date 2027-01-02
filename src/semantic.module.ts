// The Semantic slice: what brings an Index on (ADR-0060). Over the ports of the global CalibreCoreModule; never imports
// another Slice module (ADR-0019). Registered whatever the Write gate says, since an Index is this server's own file and
// nothing in the Library changes.
import { Module, type Provider } from "@nestjs/common";
import { ADVANCE_INDEX, createAdvanceIndex } from "./app/advance-index.js";
import { BOOK_TEXT_SOURCE } from "./app/ports/book-text.js";
import { CONTENT_SERVER } from "./app/ports/content-server.js";
import { EMBEDDER } from "./app/ports/embedder.js";
import { FIGURE_INVENTORY_SOURCE } from "./app/ports/figure-inventory.js";
import { BOOK_WRITER, INDEXED_BOOKS } from "./app/ports/index-store.js";
import { LIBRARY_RESOLVER } from "./app/ports/library-resolver.js";
import { STEMMER } from "./app/ports/matching.js";
import { CLOCK } from "./app/ports/runtime.js";
import { provideOverPorts } from "./provide-over-ports.js";

/** Each Semantic use-case bound over its ports (ADR-0021). */
const useCases: Provider[] = [
  provideOverPorts(ADVANCE_INDEX, createAdvanceIndex, {
    server: CONTENT_SERVER,
    libraries: LIBRARY_RESOLVER,
    texts: BOOK_TEXT_SOURCE,
    inventories: FIGURE_INVENTORY_SOURCE,
    embedder: EMBEDDER,
    stemmer: STEMMER,
    indexed: INDEXED_BOOKS,
    writer: BOOK_WRITER,
    clock: CLOCK,
  }),
];

/**
 * The Semantic Slice: each of its use-cases bound over its ports (ADR-0021). It imports no CalibreCoreModule:
 * the server and the command line register that once each, global.
 */
@Module({ providers: useCases, exports: useCases })
export class SemanticModule {}

// The Figures slice (ADR-0061): its tools and their use-cases, over the ports of the global CalibreCoreModule.
// Never imports another Slice module (ADR-0019). Registered whatever the Write gate says.
import { Module, type Provider } from "@nestjs/common";
import { createListFigures, LIST_FIGURES } from "./app/list-figures.js";
import { BOOK_TEXT_SOURCE } from "./app/ports/book-text.js";
import { FIGURE_INVENTORY_SOURCE } from "./app/ports/figure-inventory.js";
import { LIBRARY_RESOLVER } from "./app/ports/library-resolver.js";
import { provideOverPorts } from "./provide-over-ports.js";
import { figuresToolProviders } from "./tools/pipeline/registry.js";

/** Each Figures use-case bound over its ports (ADR-0021). */
const useCases: Provider[] = [
  provideOverPorts(LIST_FIGURES, createListFigures, {
    libraries: LIBRARY_RESOLVER,
    texts: BOOK_TEXT_SOURCE,
    inventories: FIGURE_INVENTORY_SOURCE,
  }),
];

/**
 * The Figures Slice: each Figures use-case bound over its ports (ADR-0021), and the tools that inject
 * them. It imports no CalibreCoreModule: AppModule registers that once, global.
 */
@Module({ providers: [...useCases, ...figuresToolProviders] })
export class FiguresModule {}

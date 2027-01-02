// The Curation slice (ADR-0041): its tools and their use-cases, over the ports of the global
// CalibreCoreModule. Never imports the Read or Write module (ADR-0019). Registered whatever the Write
// gate says, since its tools only propose.
import { Module, type Provider } from "@nestjs/common";
import { CHECK_METADATA, createCheckMetadata } from "./app/check-metadata.js";
import { createFindDuplicates, FIND_DUPLICATES } from "./app/find-duplicates.js";
import { createFindIsbn, FIND_ISBN } from "./app/find-isbn.js";
import { createLookupMetadata, LOOKUP_METADATA } from "./app/lookup-metadata.js";
import { TEXT_EXTRACTOR } from "./app/ports/converters.js";
import { CONTENT_SERVER } from "./app/ports/content-server.js";
import { LIBRARY_RESOLVER } from "./app/ports/library-resolver.js";
import { CLOCK, SETTINGS } from "./app/ports/runtime.js";
import { provideOverPorts } from "./provide-over-ports.js";
import { curationToolProviders } from "./tools/pipeline/registry.js";

/** Each Curation use-case bound over its ports (ADR-0021). */
const useCases: Provider[] = [
  provideOverPorts(CHECK_METADATA, createCheckMetadata, {
    server: CONTENT_SERVER,
    libraries: LIBRARY_RESOLVER,
    extractor: TEXT_EXTRACTOR,
    clock: CLOCK,
    settings: SETTINGS,
  }),
  provideOverPorts(FIND_ISBN, createFindIsbn, {
    server: CONTENT_SERVER,
    libraries: LIBRARY_RESOLVER,
    extractor: TEXT_EXTRACTOR,
    clock: CLOCK,
    settings: SETTINGS,
  }),
  provideOverPorts(LOOKUP_METADATA, createLookupMetadata, {
    server: CONTENT_SERVER,
    libraries: LIBRARY_RESOLVER,
    extractor: TEXT_EXTRACTOR,
    clock: CLOCK,
    settings: SETTINGS,
  }),
  provideOverPorts(FIND_DUPLICATES, createFindDuplicates, {
    server: CONTENT_SERVER,
    libraries: LIBRARY_RESOLVER,
    settings: SETTINGS,
  }),
];

/**
 * The Curation Slice: each Curation use-case bound over its ports (ADR-0021), and the tools that
 * inject them. It imports no CalibreCoreModule: AppModule registers that once, global.
 */
@Module({ providers: [...useCases, ...curationToolProviders] })
export class CurationModule {}

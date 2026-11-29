// The Write slice (ADR-0019): its tools and their use-cases. AppModule imports it only with the Write
// gate on (ADR-0009), so with the gate off no write tool is listed and no write code is built. Never
// imports the Read module.
import { Module } from "@nestjs/common";
import { CONTENT_SERVER, CONTENT_SERVER_WRITES } from "./app/ports/content-server.js";
import { LIBRARY_RESOLVER } from "./app/ports/library-resolver.js";
import { createUpdateBook, UPDATE_BOOK } from "./app/update-book.js";
import { provideOverPorts } from "./provide-over-ports.js";
import { writeToolProviders } from "./tools/pipeline/registry.js";

/** The Write Slice: each Write use-case bound over its ports (ADR-0021), and the tools that inject them. */
@Module({
  providers: [
    provideOverPorts(UPDATE_BOOK, createUpdateBook, {
      server: CONTENT_SERVER,
      writes: CONTENT_SERVER_WRITES,
      libraries: LIBRARY_RESOLVER,
    }),
    ...writeToolProviders,
  ],
})
export class WriteModule {}

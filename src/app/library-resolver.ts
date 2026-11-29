// The LibraryResolver port over the Content Server (ADR-0026): one library info request per call,
// no cache, then the domain's choice. Read and Write use-cases depend on the port, never on each
// other (ADR-0019). Domain + ports only.
import type { ContentServer } from "./ports/content-server.js";
import type { LibraryResolver } from "./ports/library-resolver.js";

/** The ports the resolver composes. */
export interface LibraryResolverPorts {
  server: ContentServer;
}

/** A {@link LibraryResolver} over the given ports. */
export function createLibraryResolver(ports: LibraryResolverPorts): LibraryResolver {
  return {
    resolve: () => {
      throw new Error(`not implemented: resolve over ${String(ports.server)}`);
    },
  };
}

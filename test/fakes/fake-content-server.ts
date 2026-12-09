// In-memory ContentServer for use-case tests (ADR-0014). Built from the builders in builders.ts;
// the contract suites in test/contracts/ keep it behaving like the real adapter over the replay
// server, so a use-case test cannot pass on behaviour Calibre does not have (ADR-0015). It is the
// write port too, with state: a read after a write sees it (ADR-0025).
// One part per capability lies under fake-content-server/ (ADR-0046); each extends the one before it
// over the shared state, and this class is the last of them. `implements` is what the compiler
// checks: a method of ContentServer that no part provides is an error here.
import type { ContentServer, ContentServerWrites } from "../../src/app/ports/content-server.js";
import { WritesPart, type WritesOptions } from "./fake-content-server/writes.js";

export { coverKey, formatFileKey } from "./fake-content-server/book-files.js";
export { type FakeCategory } from "./fake-content-server/categories.js";
export { type FakeLookup } from "./fake-content-server/metadata-lookup.js";
export { type FakeNote } from "./fake-content-server/notes.js";
export { type FakeBook } from "./fake-content-server/state.js";
export { type UploadedMetadata } from "./fake-content-server/writes.js";

/** What a test gives {@link FakeContentServer}: the options of every part, in one bag. */
export type FakeContentServerOptions = WritesOptions;

/** The Content Server and its write port, in memory, composed of the parts under fake-content-server/. */
export class FakeContentServer extends WritesPart implements ContentServer, ContentServerWrites {}

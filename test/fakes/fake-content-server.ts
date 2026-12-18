// In-memory ContentServer for use-case tests (ADR-0014). Built from the builders in builders.ts;
// the contract suites in test/contracts/ keep it behaving like the real adapter over the replay
// server, so a use-case test cannot pass on behaviour Calibre does not have (ADR-0015). It is the
// write port too, with state: a read after a write sees it (ADR-0025).
import type { ContentServer, ContentServerWrites } from "../../src/app/ports/content-server.js";
import { FileWritesPart } from "./fake-content-server/file-writes.js";
import type { WritesOptions } from "./fake-content-server/writes.js";

export { coverKey, dataFileKey, formatFileKey } from "./fake-content-server/book-files.js";
export { type FakeCategory } from "./fake-content-server/categories.js";
export { type FakeLookup } from "./fake-content-server/metadata-lookup.js";
export { type FakeNote } from "./fake-content-server/notes.js";
export { type FakeBook } from "./fake-content-server/state.js";
export { type UploadedMetadata } from "./fake-content-server/writes.js";

/** What a test gives {@link FakeContentServer}: the options of every part, in one bag. */
export type FakeContentServerOptions = WritesOptions;

/**
 * The Content Server and its write port, in memory (ADR-0046): one part per capability under
 * fake-content-server/, each extending the one before it over the shared state, this class the last.
 * `implements` is what the compiler checks: a method of ContentServer that no part provides is an error here.
 */
export class FakeContentServer extends FileWritesPart implements ContentServer, ContentServerWrites {}

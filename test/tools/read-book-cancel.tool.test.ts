// Tool seam (#151): a client that cancels a calibre_read_book call on a cache miss stops the
// converter that call started, long before the converter's time limit. Through the in-memory MCP
// client, the real Book text use-case and a stand-in ebook-convert that never finishes.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { createLocalTextExtractor } from "../../src/adapters/converters/local-text-extractor.js";
import { TEXT_EXTRACTOR } from "../../src/app/ports/converters.js";
import { TEXT_CACHE } from "../../src/app/ports/storage.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer, formatFileKey } from "../fakes/fake-content-server.js";
import { InMemoryTextCache } from "../fakes/in-memory-text-cache.js";
import { allGone, killStartedConverters, slowConverter } from "../fakes/slow-converter.js";
import { connectStdio, type Connected, type Mode } from "../helpers.js";

const root = mkdtempSync(join(tmpdir(), "read-book-cancel-"));
const open: Connected[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
});
afterAll(() => {
  killStartedConverters();
  rmSync(root, { recursive: true, force: true });
});

const shelf = aLibrary({ id: "Shelf" });
const book = aBook({ id: 3, formats: ["EPUB"] });

async function connect(mode: Mode, name: string) {
  const slow = slowConverter(join(root, name), "ebook-convert");
  const server = new FakeContentServer({
    info: { libraries: [shelf], defaultLibraryId: shelf.id },
    books: { [shelf.id]: [book] },
    files: { [formatFileKey(shelf.id, book.id, "EPUB")]: new TextEncoder().encode("PK") },
  });
  const connected = await connectStdio(mode, [], {
    server,
    providerOverrides: [
      // the converter's time limit is far past the test's: only the cancel can stop it in time
      { token: TEXT_EXTRACTOR, value: createLocalTextExtractor({ converters: { ebookConvert: slow.bin } }) },
      { token: TEXT_CACHE, value: new InMemoryTextCache() },
    ],
  });
  open.push(connected);
  return { client: connected.client, slow };
}

describe.skipIf(process.platform === "win32").each<[string, Mode]>([
  ["2026-07-28", { pin: "2026-07-28" }],
  ["legacy", "legacy"],
])("calibre_read_book cancelled by the client (%s)", (era, mode) => {
  it("stops the converter it started within a second of the cancel", async () => {
    const { client, slow } = await connect(mode, `cancel-${era}`);
    const controller = new AbortController();
    const call = client.callTool(
      { name: "calibre_read_book", arguments: { book_id: book.id } },
      { signal: controller.signal },
    );
    call.catch(() => undefined);
    const pids = await slow.started();
    controller.abort();
    expect(await allGone([pids.converter, pids.worker])).toBe(true);
  });
});

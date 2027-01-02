// Tool seam (#978): a client that cancels calibre_add_books or calibre_update_books while Calibre
// handles its first write gets no second write. Through the in-memory MCP client over a
// FakeContentServer that holds that one write until the cancel has reached the server.
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Client } from "@modelcontextprotocol/client";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { METADATA_READER, TEXT_EXTRACTOR } from "../../src/app/ports/converters.js";
import type { JsonObject } from "../../src/domain/kernel/json.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { FakeMetadataReader } from "../fakes/fake-metadata-reader.js";
import { FakeTextExtractor } from "../fakes/fake-text-extractor.js";
import { atFirstAdd, atFirstSetFields } from "../fakes/first-write.js";
import { connectStdio, fakeSettings, type Connected, type Mode } from "../helpers.js";

const root = realpathSync(mkdtempSync(join(tmpdir(), "write-cancel-")));
const paths = ["alpha", "beta", "gamma"].map((name) => join(root, `${name}.epub`));
for (const path of paths) writeFileSync(path, `text of ${path}`);
afterAll(() => rmSync(root, { recursive: true, force: true }));

const open: Connected[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
});

const testLibrary = aLibrary({ id: "test-library", name: "test-library" });
const IDS = [1, 2, 3, 4, 5];

const shelf = (books: number[]) =>
  new FakeContentServer({
    info: { libraries: [testLibrary], defaultLibraryId: testLibrary.id },
    books: { [testLibrary.id]: books.map((id) => aBook({ id, title: `Title ${id}`, tags: [] })) },
  });

const notYet = (): void => undefined;

function deferred() {
  let resolve = notYet;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

/** A write held open until the test releases it; `arrived` resolves once it is being handled. */
function heldWrite() {
  const arrived = deferred();
  const released = deferred();
  return {
    arrived: arrived.promise,
    release: released.resolve,
    hold: () => {
      arrived.resolve();
      return released.promise;
    },
  };
}

async function connect(mode: Mode, server: FakeContentServer) {
  const lines: string[] = [];
  const connected = await connectStdio(mode, [], {
    server,
    settings: { ...fakeSettings, writeEnabled: true, addRoots: [root] },
    logWriter: (line) => lines.push(line),
    providerOverrides: [
      { token: TEXT_EXTRACTOR, value: new FakeTextExtractor() },
      { token: METADATA_READER, value: new FakeMetadataReader() },
    ],
  });
  open.push(connected);
  return { client: connected.client, lines };
}

/** Call `name`, cancel it while its first write is held, and resolve once the server's call has ended. */
async function cancelAtFirstWrite(
  { client, lines }: { client: Client; lines: string[] },
  held: ReturnType<typeof heldWrite>,
  call: { name: string; arguments: JsonObject },
) {
  const controller = new AbortController();
  const ended = () => lines.filter((line) => line.includes(call.name)).length;
  const before = ended();
  const answer = client.callTool(call, { signal: controller.signal });
  answer.catch(() => undefined);
  await held.arrived;
  controller.abort();
  // one round trip on the same pipe: the server has read the cancel before it
  await client.listTools();
  held.release();
  await vi.waitFor(() => expect(ended()).toBeGreaterThan(before));
}

describe.each<[string, Mode]>([
  ["2026-07-28", { pin: "2026-07-28" }],
  ["legacy", "legacy"],
])("a Write call cancelled by the client (%s)", (_era, mode) => {
  it.each<[string, JsonObject]>([
    ["paths", { paths }],
    ["folder", { folder: root }],
  ])("calibre_add_books uploads no second file (%s)", async (_mode, args) => {
    const server = shelf([]);
    const held = heldWrite();
    atFirstAdd(server, held.hold);
    const connected = await connect(mode, server);

    await cancelAtFirstWrite(connected, held, { name: "calibre_add_books", arguments: args });

    expect(server.uploads.map((upload) => upload.name)).toEqual(["alpha.epub"]);
  });

  it("calibre_update_books writes no second Book", async () => {
    const server = shelf(IDS);
    const held = heldWrite();
    atFirstSetFields(server, held.hold);
    const connected = await connect(mode, server);
    const args = { book_ids: IDS, add_tags: ["to-check"] };
    // neither connection declares elicitation, so the Preview gives its confirmation in-band
    const preview = await connected.client.callTool({ name: "calibre_update_books", arguments: args });
    const { confirmation } = z.object({ confirmation: z.string() }).parse(preview.structuredContent);

    await cancelAtFirstWrite(connected, held, {
      name: "calibre_update_books",
      arguments: { ...args, confirmation },
    });

    expect(server.writes).toHaveLength(1);
  });
});

// Tool seam (#576, ADR-0047): calibre_add_books tags_from_folders through the in-memory MCP client, over
// the real LocalFiles adapter on the import folder: the wire name, its default of false, the input
// schema, and the text carrying what structuredContent says.
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { METADATA_READER, TEXT_EXTRACTOR } from "../../src/app/ports/converters.js";
import { parityGaps } from "../catalog/channel-parity.js";
import { aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { FakeMetadataReader } from "../fakes/fake-metadata-reader.js";
import { FakeTextExtractor } from "../fakes/fake-text-extractor.js";
import {
  importFolderTree,
  writeImportFolder,
  type ImportFolderPlaces,
} from "../fixtures/import-folder/import-folder.js";
import { connectStdio, fakeSettings, type Connected } from "../helpers.js";

const base = realpathSync(mkdtempSync(join(tmpdir(), "add-books-folder-tags-")));
let places: ImportFolderPlaces;
beforeAll(async () => {
  places = writeImportFolder(base, await importFolderTree());
});
afterAll(() => rmSync(base, { recursive: true, force: true }));

const open: Connected[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
});

const library = aLibrary({ id: "test-library", name: "test-library" });

async function connect(server: FakeContentServer): Promise<Connected["client"]> {
  const connected = await connectStdio({ pin: "2026-07-28" }, [], {
    server,
    settings: { ...fakeSettings, writeEnabled: true, addRoots: [places.root] },
    providerOverrides: [
      { token: TEXT_EXTRACTOR, value: new FakeTextExtractor() },
      { token: METADATA_READER, value: new FakeMetadataReader() },
    ],
  });
  open.push(connected);
  return connected.client;
}

const emptyLibrary = (): FakeContentServer =>
  new FakeContentServer({
    info: { libraries: [library], defaultLibraryId: library.id },
    books: { [library.id]: [] },
  });

const textOf = (result: { content: { type: string; text?: string }[] }): string =>
  result.content.map((c) => (c.type === "text" ? (c.text ?? "") : "")).join("\n");

const tagsWritten = (server: FakeContentServer): unknown[] =>
  server.writes.flatMap((write) => ("tags" in write.changes ? [write.changes["tags"]] : []));

describe("calibre_add_books with tags_from_folders", () => {
  it("lists tags_from_folders as an optional boolean of the input schema", async () => {
    const { tools } = await (await connect(emptyLibrary())).listTools();
    const tool = tools.find((t) => t.name === "calibre_add_books");

    expect(tool?.inputSchema.properties?.["tags_from_folders"]).toMatchObject({ type: "boolean" });
    expect(tool?.inputSchema.required ?? []).not.toContain("tags_from_folders");
  });

  it("tags the sub-folder's file with its folder, and says so in the text", async () => {
    const server = emptyLibrary();
    const client = await connect(server);

    const result = await client.callTool({
      name: "calibre_add_books",
      arguments: { folder: places.folder, tags_from_folders: true },
    });

    expect(tagsWritten(server)).toEqual([["Fiction"]]);
    expect(parityGaps(result.structuredContent ?? {}, textOf(result))).toEqual([]);
    expect(textOf(result)).toMatch(/- Fiction\/The Time Machine\.epub: added[^\n]*tags/);
  });

  it("tags nothing when the call leaves tags_from_folders out", async () => {
    const server = emptyLibrary();
    const client = await connect(server);

    await client.callTool({ name: "calibre_add_books", arguments: { folder: places.folder } });

    expect(tagsWritten(server)).toEqual([]);
  });
});

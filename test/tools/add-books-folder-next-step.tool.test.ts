// Tool seam (#575, ADR-0047): the last page of a Folder import through the in-memory MCP client, over
// the real LocalFiles adapter. The closing line is in the text and its query is check_query in
// structuredContent; calibre_check_metadata given that query checks the Books the run added.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { METADATA_READER, TEXT_EXTRACTOR } from "../../src/app/ports/converters.js";
import { parityGaps } from "../catalog/channel-parity.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { FakeMetadataReader } from "../fakes/fake-metadata-reader.js";
import { FakeTextExtractor } from "../fakes/fake-text-extractor.js";
import { connectStdio, fakeSettings, type Connected } from "../helpers.js";

const base = realpathSync(mkdtempSync(join(tmpdir(), "add-books-next-step-tool-")));
const folder = join(base, "Shelf");
const TITLES = { "a.epub": "Alpha", "b.epub": "Bravo" };
beforeAll(() => {
  mkdirSync(folder);
  for (const [name, title] of Object.entries(TITLES)) writeFileSync(join(folder, name), title);
});
afterAll(() => rmSync(base, { recursive: true, force: true }));

const open: Connected[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
});

const testLibrary = aLibrary({ id: "test-library", name: "test-library" });

async function connect() {
  const server = new FakeContentServer({
    info: { libraries: [testLibrary], defaultLibraryId: testLibrary.id },
    books: { [testLibrary.id]: [aBook({ id: 5, title: "Dune" })] },
    uploads: Object.fromEntries(
      Object.entries(TITLES).map(([name, title]) => [name, { title, authors: ["Ann Author"] }]),
    ),
  });
  const metadata = new FakeMetadataReader(
    Object.fromEntries(Object.values(TITLES).map((title) => [title, { title, authors: ["Ann Author"] }])),
  );
  const connected = await connectStdio({ pin: "2026-07-28" }, [], {
    server,
    settings: { ...fakeSettings, writeEnabled: true, addRoots: [base] },
    providerOverrides: [
      { token: TEXT_EXTRACTOR, value: new FakeTextExtractor() },
      { token: METADATA_READER, value: metadata },
    ],
  });
  open.push(connected);
  return connected.client;
}

function textOf(result: { content: { type: string; text?: string }[] }): string {
  return result.content.map((c) => (c.type === "text" ? (c.text ?? "") : "")).join("\n");
}

describe("calibre_add_books, the next call of a folder's last page", () => {
  it("says the line in the text and gives its query as check_query, which the check accepts", async () => {
    const client = await connect();

    const added = await client.callTool({
      name: "calibre_add_books",
      arguments: { folder, library_id: "test-library" },
    });
    const checked = await client.callTool({
      name: "calibre_check_metadata",
      arguments: { library_id: "test-library", query: "id:>=6" },
    });

    expect(added.structuredContent).toMatchObject({ next_cursor: null, check_query: "id:>=6" });
    expect(textOf(added).split("\n").at(-1)).toMatch(
      /^Next: calibre_check_metadata with library_id test-library and query "id:>=6"/,
    );
    expect(parityGaps(added.structuredContent ?? {}, textOf(added))).toEqual([]);
    expect(checked.structuredContent).toMatchObject({ matched: 2 });
  });
});

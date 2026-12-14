// Tool seam (#33): calibre_add_books through the in-memory MCP client, over a FakeContentServer,
// the real LocalFiles adapter on a temporary add root, and fake converters. A mixed batch (one
// file added and fixed, one duplicate not uploaded) with every fact in the text and in
// structuredContent (ADR-0010), titles inside the Untrusted fence (#117); and a path outside
// CALIBRE_MCP_ADD_ROOTS, refused before anything is read or sent.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { METADATA_READER, TEXT_EXTRACTOR } from "../../src/app/ports/converters.js";
import { parityGaps } from "../catalog/channel-parity.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { FakeMetadataReader } from "../fakes/fake-metadata-reader.js";
import { FakeTextExtractor } from "../fakes/fake-text-extractor.js";
import { connectStdio, fakeSettings, type Connected } from "../helpers.js";

const base = realpathSync(mkdtempSync(join(tmpdir(), "add-books-tool-")));
const root = join(base, "books");
mkdirSync(root);
const slugged = join(root, "advanced-microservices.pdf");
const learningGo = join(root, "learning-go-2nd-edition.epub");
writeFileSync(slugged, "Chapter 1. Services");
writeFileSync(learningGo, "Learning Go\nISBN 978-0-306-40615-7\n");
afterAll(() => rmSync(base, { recursive: true, force: true }));

const open: Connected[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
});

const testLibrary = aLibrary({ id: "test-library", name: "test-library" });

function shelf(): FakeContentServer {
  return new FakeContentServer({
    info: { libraries: [testLibrary], defaultLibraryId: testLibrary.id },
    books: { [testLibrary.id]: [aBook({ id: 210, title: "Advanced Microservices", authors: ["Thomas Hunter II"] })] },
    matches: { [testLibrary.id]: { 'title:"Advanced Microservices"': [210] } },
  });
}

async function connect(server: FakeContentServer): Promise<Connected["client"]> {
  const connected = await connectStdio({ pin: "2026-07-28" }, [], {
    server,
    settings: { ...fakeSettings, writeEnabled: true, addRoots: [root] },
    providerOverrides: [
      { token: TEXT_EXTRACTOR, value: new FakeTextExtractor() },
      { token: METADATA_READER, value: new FakeMetadataReader() },
    ],
  });
  open.push(connected);
  return connected.client;
}

function textOf(result: { content: { type: string; text?: string }[] }): string {
  return result.content.map((c) => (c.type === "text" ? (c.text ?? "") : "")).join("\n");
}

/** A title inside a fence, whatever its nonce. */
const fenced = (title: string): RegExp =>
  new RegExp(String.raw`^\[untrusted ([0-9a-f]{8,})\]\n${title}\n\[/untrusted \1\]$`);

describe("calibre_add_books", () => {
  it("adds one file and reports the other as a duplicate, in the text and in structuredContent", async () => {
    const server = shelf();
    const client = await connect(server);

    const result = await client.callTool({
      name: "calibre_add_books",
      arguments: { paths: [slugged, learningGo], library_id: "test-library" },
    });

    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toEqual({
      library_id: "test-library",
      files: [
        {
          path: slugged,
          outcome: "duplicate",
          title: expect.stringMatching(fenced("Advanced Microservices")),
          duplicate_of: [210],
          reason: "title",
        },
        {
          path: learningGo,
          outcome: "added",
          book_id: 211,
          title: expect.stringMatching(fenced("Learning Go 2nd Edition")),
          fixed: ["title", "identifiers"],
        },
      ],
    });
    const text = textOf(result);
    expect(text).toContain(
      `- ${slugged}: duplicate of Book 210 (same title), not uploaded. To add it anyway, call again with allow_duplicate: true.`,
    );
    expect(text).toContain(`- ${learningGo}: added as Book 211; this server then set title, identifiers.`);
    expect(parityGaps(result.structuredContent ?? {}, text)).toEqual([]);
    expect(server.uploads.map((u) => u.name)).toEqual(["learning-go-2nd-edition.epub"]);
  });

  it("refuses a path outside CALIBRE_MCP_ADD_ROOTS, reading and sending nothing", async () => {
    const server = shelf();
    const client = await connect(server);

    const result = await client.callTool({
      name: "calibre_add_books",
      arguments: { paths: [join(base, "elsewhere.pdf")], library_id: "test-library" },
    });

    expect(result.structuredContent).toEqual({
      library_id: "test-library",
      files: [
        {
          path: join(base, "elsewhere.pdf"),
          outcome: "refused",
          code: "path_not_allowed",
          message: `The path is outside the folders this server may add from: ${root}. Move the file into one of them, or ask the user to add its folder to CALIBRE_MCP_ADD_ROOTS.`,
        },
      ],
    });
    expect(textOf(result)).toContain(`- ${join(base, "elsewhere.pdf")}: refused [path_not_allowed]`);
    expect(parityGaps(result.structuredContent ?? {}, textOf(result))).toEqual([]);
    expect([server.uploads, server.searches]).toEqual([[], []]);
  });

  it("maps an unconfirmed upload and a fix that failed to their wire names", async () => {
    const server = shelf();
    server.failNext("addBook", { code: "write_unconfirmed", retryable: false, url: fakeSettings.serverUrl });
    server.failNext("setFields", { code: "write_access_denied", retryable: false, url: "u", reason: "no" });
    const client = await connect(server);

    const result = await client.callTool({
      name: "calibre_add_books",
      arguments: { paths: [learningGo, learningGo], library_id: "test-library", allow_duplicate: "true" },
    });

    expect(result.structuredContent).toMatchObject({
      files: [
        { path: learningGo, outcome: "unconfirmed", code: "write_unconfirmed" },
        { path: learningGo, outcome: "added", book_id: 211, fixed: [], fix_failed: "write_access_denied" },
      ],
    });
    expect(parityGaps(result.structuredContent ?? {}, textOf(result))).toEqual([]);
  });

  it("is an error naming the Libraries when two are served and the call names none", async () => {
    const work = aLibrary({ id: "Work", name: "Work" });
    const server = new FakeContentServer({
      info: { libraries: [testLibrary, work], defaultLibraryId: testLibrary.id },
    });
    const result = await (
      await connect(server)
    ).callTool({ name: "calibre_add_books", arguments: { paths: [slugged] } });
    expect([result.isError, textOf(result).startsWith("[library_not_found]"), server.uploads]).toEqual([
      true,
      true,
      [],
    ]);
  });

  it("is listed with the Write tools, additive and not idempotent, when the Write gate is on", async () => {
    const { tools } = await (await connect(shelf())).listTools();
    const tool = tools.find((t) => t.name === "calibre_add_books");
    expect([tool?.annotations, Object.keys(tool?.inputSchema.properties ?? {})]).toEqual([
      { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
      ["paths", "folder", "cursor", "tags_from_folders", "library_id", "allow_duplicate", "confirmation"],
    ]);
  });
});

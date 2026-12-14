// Tool seam (#571, ADR-0047): calibre_add_books given a folder, through the in-memory MCP client,
// over the real LocalFiles adapter on the import folder and fake converters. The wire names of the
// folder summary and no_text, paths relative to the folder, the Test library duplicate's title in the
// Untrusted fence, the text carrying every fact of structuredContent; folder with paths and a folder
// outside CALIBRE_MCP_ADD_ROOTS refused before anything is sent; the tool absent with the Write gate off.
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { METADATA_READER, TEXT_EXTRACTOR } from "../../src/app/ports/converters.js";
import { ok } from "../../src/domain/kernel/result.js";
import { parityGaps } from "../catalog/channel-parity.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { FakeMetadataReader } from "../fakes/fake-metadata-reader.js";
import { FakeTextExtractor } from "../fakes/fake-text-extractor.js";
import {
  importFolderTree,
  TIME_MACHINE,
  writeImportFolder,
  type ImportFolderPlaces,
  type ImportFolderTree,
} from "../fixtures/import-folder/import-folder.js";
import { connectStdio, fakeSettings, type Connected } from "../helpers.js";

const base = realpathSync(mkdtempSync(join(tmpdir(), "add-books-folder-tool-")));
let tree: ImportFolderTree;
let places: ImportFolderPlaces;
beforeAll(async () => {
  tree = await importFolderTree();
  places = writeImportFolder(base, tree);
});
afterAll(() => rmSync(base, { recursive: true, force: true }));

const open: Connected[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
});

const testLibrary = aLibrary({ id: "test-library", name: "test-library" });
const decode = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);

/** The Test library's The Time Machine, found by its title; Calibre reads The Lighthouse's title. */
function shelf(): FakeContentServer {
  return new FakeContentServer({
    info: { libraries: [testLibrary], defaultLibraryId: testLibrary.id },
    books: {
      [testLibrary.id]: [
        aBook({ id: TIME_MACHINE.bookId, title: TIME_MACHINE.title, authors: [...TIME_MACHINE.authors] }),
      ],
    },
    matches: { [testLibrary.id]: { [`title:"${TIME_MACHINE.title}"`]: [TIME_MACHINE.bookId] } },
    // Calibre reads the EPUB's own title, as the real one does
    uploads: { "the-lighthouse (1).epub": { title: "The Lighthouse", authors: ["Test Author"] } },
  });
}

/** Converters that know the import folder: the PDF texts and the EPUBs' embedded titles. */
function converters() {
  const texts = new Map([
    [decode(tree.files["go-in-practice.pdf"] ?? new Uint8Array()), "Go in Practice\n" + "text ".repeat(60)],
    [decode(tree.files["scan-0001.pdf"] ?? new Uint8Array()), " \n"],
  ]);
  const extractor = new FakeTextExtractor((file) =>
    ok({ text: texts.get(decode(file.bytes)) ?? "", converter: file.format === "pdf" ? "pdftotext" : "ebook-convert" }),
  );
  const metadata = new FakeMetadataReader({
    [decode(tree.files["Fiction/The Time Machine.epub"] ?? new Uint8Array())]: {
      title: TIME_MACHINE.title,
      authors: [...TIME_MACHINE.authors],
    },
    [decode(tree.files["the-lighthouse.epub"] ?? new Uint8Array())]: {
      title: "The Lighthouse",
      authors: ["Test Author"],
    },
  });
  return [
    { token: TEXT_EXTRACTOR, value: extractor },
    { token: METADATA_READER, value: metadata },
  ];
}

async function connect(server: FakeContentServer, writeEnabled = true): Promise<Connected["client"]> {
  const connected = await connectStdio({ pin: "2026-07-28" }, [], {
    server,
    settings: { ...fakeSettings, writeEnabled, addRoots: [places.root] },
    providerOverrides: converters(),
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

describe("calibre_add_books with folder", () => {
  it("adds the folder's ebook files, reporting paths relative to it, the skipped counts and no_text", async () => {
    const server = shelf();
    const client = await connect(server);

    const result = await client.callTool({
      name: "calibre_add_books",
      arguments: { folder: places.folder, library_id: "test-library" },
    });

    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toMatchObject({
      library_id: "test-library",
      files: [
        {
          path: "Fiction/The Time Machine.epub",
          outcome: "duplicate",
          title: expect.stringMatching(fenced(TIME_MACHINE.title)),
          duplicate_of: [TIME_MACHINE.bookId],
        },
        { path: "go-in-practice.pdf", outcome: "added" },
        { path: "scan-0001.pdf", outcome: "added", no_text: true },
        { path: "the-lighthouse (1).epub", outcome: "added" },
        { path: "the-lighthouse.epub", outcome: "same_file", same_as: "the-lighthouse (1).epub" },
      ],
      folder: {
        path: places.folder,
        files: 5,
        skipped: { hidden: 3, partial: 2, not_ebook: 1, empty: 1, link_out_of_root: 1 },
        no_text: 1,
      },
    });
    expect(server.uploads.map((u) => u.name)).toEqual([
      "go-in-practice.pdf",
      "scan-0001.pdf",
      "the-lighthouse (1).epub",
    ]);
  });

  it("says every fact of structuredContent in the text, and names no skipped file", async () => {
    const client = await connect(shelf());

    const result = await client.callTool({
      name: "calibre_add_books",
      arguments: { folder: places.folder, library_id: "test-library" },
    });

    const text = textOf(result);
    expect(parityGaps(result.structuredContent ?? {}, text)).toEqual([]);
    expect(text).toContain("Skipped, not read: 3 hidden, 2 partial, 1 not_ebook, 1 empty, 1 link_out_of_root.");
    expect(text).toMatch(/- scan-0001\.pdf: added as Book \d+[^\n]* no_text: its first pages gave no text/);
    expect(
      [".DS_Store", ".hidden", ".cache", ".part", ".crdownload", "empty.pdf", "notes.txt", "escape.pdf"].filter(
        (name) => text.includes(name),
      ),
    ).toEqual([]);
  });

  it("counts same_file in the last page's totals", async () => {
    const client = await connect(shelf());

    const result = await client.callTool({
      name: "calibre_add_books",
      arguments: { folder: places.folder, library_id: "test-library" },
    });

    expect(result.structuredContent).toMatchObject({
      totals: { added: 3, duplicate: 1, refused: 0, unconfirmed: 0, no_text: 1, same_file: 1 },
    });
    expect(textOf(result)).toContain("0 unconfirmed, 1 same_file, 1 no_text.");
  });

  it("lists same_file and same_as in the output schema", async () => {
    const { tools } = await (await connect(shelf())).listTools();
    const tool = tools.find((t) => t.name === "calibre_add_books");

    expect(tool?.outputSchema?.["properties"]).toMatchObject({
      files: {
        items: {
          properties: {
            outcome: { enum: ["added", "duplicate", "refused", "unconfirmed", "same_file"] },
            same_as: { type: "string" },
          },
        },
      },
    });
  });

  it("refuses folder with paths as invalid_input, sending nothing", async () => {
    const server = shelf();
    const client = await connect(server);

    const result = await client.callTool({
      name: "calibre_add_books",
      arguments: { folder: places.folder, paths: [join(places.folder, "go-in-practice.pdf")] },
    });

    expect([result.isError, textOf(result), server.uploads, server.searches]).toEqual([
      true,
      "[invalid_input] Give either folder or paths, not both.",
      [],
      [],
    ]);
  });

  it("refuses a folder outside CALIBRE_MCP_ADD_ROOTS with path_not_allowed and the roots", async () => {
    const server = shelf();
    const client = await connect(server);

    const result = await client.callTool({
      name: "calibre_add_books",
      arguments: { folder: places.outside, library_id: "test-library" },
    });

    expect([result.isError, textOf(result), server.uploads]).toEqual([
      true,
      `[path_not_allowed] The folder is outside the folders this server may add from: ${places.root}. Ask the user for ` +
        "the folder's path as their computer shows it (a path inside a virtual machine or sandbox is not one), or to " +
        "add it to CALIBRE_MCP_ADD_ROOTS.",
      [],
    ]);
  });

  it("lists folder beside paths, with the annotations of an additive write", async () => {
    const { tools } = await (await connect(shelf())).listTools();
    const tool = tools.find((t) => t.name === "calibre_add_books");

    expect([tool?.annotations, Object.keys(tool?.inputSchema.properties ?? {}), tool?.inputSchema.required]).toEqual([
      { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
      ["paths", "folder", "cursor", "tags_from_folders", "library_id", "allow_duplicate", "confirmation"],
      undefined,
    ]);
  });

  it("is absent with the Write gate off", async () => {
    const { tools } = await (await connect(shelf(), false)).listTools();

    expect(tools.map((t) => t.name)).not.toContain("calibre_add_books");
  });
});

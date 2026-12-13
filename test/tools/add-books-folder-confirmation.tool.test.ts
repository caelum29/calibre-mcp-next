// Tool seam (#574, ADR-0047): calibre_add_books given a folder of more than 20 files, through the
// in-memory MCP client over FakeLocalFiles and fake converters. A client that declares form
// elicitation gets the Preview as one form, and on the human's yes the folder is added over pages
// whose Cursor asks nothing again; a no uploads nothing. A client without elicitation, or a legacy
// connection, gets the in-band Preview with its confirmation under its wire names, the text carrying
// every fact of structuredContent, and adds on the call that passes it back.
import type { ElicitRequest, ElicitResult } from "@modelcontextprotocol/client";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { METADATA_READER, TEXT_EXTRACTOR } from "../../src/app/ports/converters.js";
import { LOCAL_FILES } from "../../src/app/ports/local-files.js";
import type { JsonObject } from "../../src/domain/kernel/json.js";
import { ok } from "../../src/domain/kernel/result.js";
import { parityGaps } from "../catalog/channel-parity.js";
import { aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { FakeLocalFiles } from "../fakes/fake-local-files.js";
import { FakeMetadataReader } from "../fakes/fake-metadata-reader.js";
import { FakeTextExtractor } from "../fakes/fake-text-extractor.js";
import { connectStdio, fakeSettings, type Connected, type Mode } from "../helpers.js";

const open: Connected[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
});

const testLibrary = aLibrary({ id: "test-library", name: "test-library" });
const BIG = "/books/Big";

/** 55 ebook files of 9 bytes each (495 bytes): 50 papers and 5 novels, more than one page of 50. */
function bigFolder(): Record<string, string> {
  const papers = Array.from({ length: 50 }, (_, i): [string, string] => {
    const n = String(i + 1).padStart(2, "0");
    return [`${BIG}/Papers/p${n}.pdf`, `paper-${n}x`];
  });
  const novels = [1, 2, 3, 4, 5].map((n): [string, string] => [`${BIG}/Novels/n${n}.epub`, `novel-00${n}`]);
  return Object.fromEntries([...papers, ...novels, [`${BIG}/.DS_Store`, "finder"]]);
}

interface Connection {
  mode?: Mode;
  /** The human's answer to each form; undefined = the client declares no elicitation. */
  answer?: ElicitResult;
  /** Where the Server log's lines go. */
  logWriter?: (line: string) => void;
}

/** A Write-gate-on connection over the big folder; the forms the human saw are collected in `asked`. */
async function connect({ mode = { pin: "2026-07-28" }, answer, logWriter }: Connection = {}) {
  const server = new FakeContentServer({
    info: { libraries: [testLibrary], defaultLibraryId: testLibrary.id },
    books: { [testLibrary.id]: [] },
  });
  const contents = bigFolder();
  // each file's text is its own title, so no two files are the same Book
  const metadata = new FakeMetadataReader(
    Object.fromEntries(Object.values(contents).map((title) => [title, { title, authors: ["Ann Author"] }])),
  );
  const extractor = new FakeTextExtractor((file) =>
    ok({ text: new TextDecoder().decode(file.bytes), converter: "ebook-convert" }),
  );
  const connected = await connectStdio(mode, [], {
    server,
    settings: { ...fakeSettings, writeEnabled: true, addRoots: ["/books"] },
    providerOverrides: [
      { token: LOCAL_FILES, value: new FakeLocalFiles({ roots: ["/books"], files: contents }) },
      { token: TEXT_EXTRACTOR, value: extractor },
      { token: METADATA_READER, value: metadata },
    ],
    ...(answer && { clientCapabilities: { elicitation: { form: {} } } }),
    ...(logWriter && { logWriter }),
  });
  open.push(connected);
  const asked: ElicitRequest["params"][] = [];
  if (answer) {
    connected.client.setRequestHandler("elicitation/create", (request) => {
      asked.push(request.params);
      return answer;
    });
  }
  return { client: connected.client, server, asked };
}

function textOf(result: { content: { type: string; text?: string }[] }): string {
  return result.content.map((c) => (c.type === "text" ? (c.text ?? "") : "")).join("\n");
}

const add = (client: Connected["client"], args: JsonObject) =>
  client.callTool({ name: "calibre_add_books", arguments: { library_id: "test-library", ...args } });

const withCursor = z.object({ next_cursor: z.string() });
const withConfirmation = z.object({ confirmation: z.string() });

describe("calibre_add_books, a large folder with elicitation", () => {
  it("asks the human once, then adds every file over two pages without asking again", async () => {
    const { client, server, asked } = await connect({ answer: { action: "accept", content: { confirm: true } } });

    const first = await add(client, { folder: BIG });
    const second = await add(client, { cursor: withCursor.parse(first.structuredContent).next_cursor });

    expect([asked.length, server.uploads.length, second.structuredContent]).toEqual([
      1,
      55,
      expect.objectContaining({ next_cursor: null, totals: expect.objectContaining({ added: 55 }) }),
    ]);
    expect(asked[0]?.message).toMatch(
      /^Add the 55 ebook files of folder \/books\/Big \(495 bytes\) to Library test-library\?/,
    );
  });

  it("uploads nothing when the human declines", async () => {
    const { client, server } = await connect({ answer: { action: "decline" } });

    const result = await add(client, { folder: BIG });

    expect([Boolean(result.isError), result.structuredContent, server.uploads]).toEqual([
      false,
      expect.objectContaining({ declined: true, files: [] }),
      [],
    ]);
    expect(textOf(result)).toContain("The user declined: nothing was uploaded from folder /books/Big.");
  });

  it("names the Library on the tool call line of the call that asks the human", async () => {
    const lines: string[] = [];
    const { client } = await connect({ answer: { action: "decline" }, logWriter: (line) => void lines.push(line) });

    await add(client, { folder: BIG });
    const calls = lines.flatMap((line) =>
      line.includes('"tool call"') ? [line.includes('"libraryId":"test-library"')] : [],
    );

    expect(calls).toEqual([true, true]);
  });

  it("asks the human even when the model passes a confirmation of its own", async () => {
    const { client, server, asked } = await connect({ answer: { action: "decline" } });

    await add(client, { folder: BIG, confirmation: "anything" });

    expect([asked.length, server.uploads]).toEqual([1, []]);
  });
});

describe.each<[string, Mode]>([
  ["a client without elicitation", { pin: "2026-07-28" }],
  ["a legacy connection", "legacy"],
])("calibre_add_books, a large folder in-band for %s", (_, mode) => {
  it("gives the Preview under its wire names, every fact in the text, and uploads nothing", async () => {
    const { client, server } = await connect({ mode });

    const result = await add(client, { folder: BIG });

    expect([Boolean(result.isError), result.structuredContent, server.uploads]).toEqual([
      false,
      {
        library_id: "test-library",
        files: [],
        folder: { path: BIG, files: 55, skipped: { hidden: 1 }, no_text: 0 },
        preview: {
          bytes: 495,
          formats: [
            { format: "pdf", files: 50, bytes: 450 },
            { format: "epub", files: 5, bytes: 45 },
          ],
          sub_folders: [
            { path: "Novels", files: 5 },
            { path: "Papers", files: 50 },
          ],
          first_paths: [
            "Novels/n1.epub",
            "Novels/n2.epub",
            "Novels/n3.epub",
            "Novels/n4.epub",
            "Novels/n5.epub",
            "Papers/p01.pdf",
            "Papers/p02.pdf",
            "Papers/p03.pdf",
            "Papers/p04.pdf",
            "Papers/p05.pdf",
          ],
        },
        confirmation: expect.any(String),
        expires_at: expect.any(String),
      },
      [],
    ]);
    expect(parityGaps(result.structuredContent ?? {}, textOf(result))).toEqual([]);
  });

  it("adds the folder on the call that passes the confirmation back, and its Cursor asks nothing", async () => {
    const { client, server } = await connect({ mode });
    const { confirmation } = withConfirmation.parse((await add(client, { folder: BIG })).structuredContent);

    const first = await add(client, { folder: BIG, confirmation });
    const second = await add(client, { cursor: withCursor.parse(first.structuredContent).next_cursor });

    expect([server.uploads.length, second.structuredContent]).toEqual([
      55,
      expect.objectContaining({ next_cursor: null }),
    ]);
  });

  it("answers a forged confirmation with confirmation_invalid, telling the model to pass the folder again", async () => {
    const { client, server } = await connect({ mode });

    const result = await add(client, { folder: BIG, confirmation: "eyJ2IjoxfQ.forged" });

    expect([result.isError, server.uploads]).toEqual([true, []]);
    expect(textOf(result)).toMatch(
      /^\[confirmation_invalid\] .*Nothing was uploaded\..*Pass the folder, not the cursor/,
    );
  });
});

// Tool seam of #183: calibre_get_book's download links and Data files through the in-memory MCP
// client, in the text and in structuredContent alike, never with the Content Server login.
import { afterEach, describe, expect, it } from "vitest";
import { withoutCoverQuery } from "../../src/domain/book/book-files.js";
import { parityGaps } from "../catalog/channel-parity.js";
import { aBook, aCalibreVersion, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { connectStdio, fakeSettings, type Connected } from "../helpers.js";

const open: Connected[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
});

async function connect(server: FakeContentServer, serverUrl = fakeSettings.serverUrl): Promise<Connected["client"]> {
  const connected = await connectStdio({ pin: "2026-07-28" }, [], { server, settings: { ...fakeSettings, serverUrl } });
  open.push(connected);
  return connected.client;
}

function textOf(result: { content: { type: string; text?: string }[] }): string {
  return result.content.map((c) => (c.type === "text" ? (c.text ?? "") : "")).join("\n");
}

const library = aLibrary({ id: "test-library", name: "test-library" });

function testLibrary(version = "9.20.0"): FakeContentServer {
  return new FakeContentServer({
    info: { libraries: [library], defaultLibraryId: library.id, calibreVersion: aCalibreVersion(version) },
    books: {
      [library.id]: [
        aBook({ id: 8, formats: ["EPUB", "PDF"] }),
        aBook({ id: 9, formats: ["EPUB"] }),
        aBook({ id: 12, formats: ["PDF"] }),
      ],
    },
    matches: { [library.id]: { [withoutCoverQuery(9)]: [9] } },
    dataFiles: { [library.id]: { 12: [{ name: "errata.txt", size: 111 }] } },
  });
}

const call = (client: Connected["client"], bookId: number) =>
  client.callTool({ name: "calibre_get_book", arguments: { book_id: bookId } });

describe("calibre_get_book: download links and Data files (#183)", () => {
  it("gives Book 8 a link per Format and a cover link, in the text and in structuredContent", async () => {
    const result = await call(await connect(testLibrary()), 8);
    expect(result.isError).toBeFalsy();
    const text = textOf(result);
    expect(text).toContain(
      [
        "Download EPUB: http://localhost:8080/get/EPUB/8/test-library",
        "Download PDF: http://localhost:8080/get/PDF/8/test-library",
        "Cover: http://localhost:8080/get/cover/8/test-library",
        "Data files: —",
      ].join("\n"),
    );
    expect(result.structuredContent).toMatchObject({
      download_links: [
        { format: "EPUB", url: "http://localhost:8080/get/EPUB/8/test-library" },
        { format: "PDF", url: "http://localhost:8080/get/PDF/8/test-library" },
      ],
      cover_link: "http://localhost:8080/get/cover/8/test-library",
      data_files: [],
    });
    expect(parityGaps(result.structuredContent, text)).toEqual([]);
  });

  it("says Book 9 has no cover", async () => {
    const result = await call(await connect(testLibrary()), 9);
    expect(textOf(result)).toContain("Cover: —");
    expect(result.structuredContent).toMatchObject({ cover_link: null });
  });

  it("lists Book 12's Data file by name and size", async () => {
    const result = await call(await connect(testLibrary()), 12);
    expect(textOf(result)).toContain("Data files: errata.txt (111 bytes)");
    expect(result.structuredContent).toMatchObject({ data_files: [{ name: "errata.txt", size: 111 }] });
    expect(parityGaps(result.structuredContent, textOf(result))).toEqual([]);
  });

  it("gives the details without a Data files section and without an error on Calibre 7.22", async () => {
    const result = await call(await connect(testLibrary("7.22")), 12);
    expect(result.isError).toBeFalsy();
    expect(textOf(result)).not.toContain("Data files");
    expect(result.structuredContent).toMatchObject({ book: { book_id: 12 }, data_files: null });
  });

  it("gives the details without a Data files section and without an error on Calibre 9.17", async () => {
    const result = await call(await connect(testLibrary("9.17")), 12);
    expect(result.isError).toBeFalsy();
    expect(textOf(result)).not.toContain("Data files");
    expect(result.structuredContent).toMatchObject({ book: { book_id: 12 }, data_files: null });
  });

  it("gives the details without a Data files section when Calibre refuses to list them", async () => {
    const server = testLibrary();
    server.failDataFilesWith({ code: "login_required", retryable: false, url: fakeSettings.serverUrl });
    const result = await call(await connect(server), 12);
    expect(result.isError).toBeFalsy();
    expect(textOf(result)).not.toContain("Data files");
  });

  it("never puts the login of the Content Server URL in a link", async () => {
    const result = await call(await connect(testLibrary(), "http://user:pass@host:8080"), 8);
    const both = `${textOf(result)}\n${JSON.stringify(result.structuredContent)}`;
    expect(both).toContain("http://host:8080/get/EPUB/8/test-library");
    expect(both).not.toMatch(/user|pass/);
  });
});

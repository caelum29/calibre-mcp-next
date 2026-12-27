// Tool seam of #474: calibre_get_book's include_cover argument and its image block, through the
// in-memory MCP client.
import { afterEach, describe, expect, it } from "vitest";
import { withoutCoverQuery } from "../../src/domain/book/book-files.js";
import { aBook, aCalibreVersion, aLibrary } from "../fakes/builders.js";
import { coverKey, FakeContentServer } from "../fakes/fake-content-server.js";
import { connectStdio, type Connected } from "../helpers.js";

const open: Connected[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
});

const library = aLibrary({ id: "test-library", name: "test-library" });
const JPEG = { bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), mimeType: "image/jpeg" };
const IMAGE = { type: "image", data: "/9j/2Q==", mimeType: "image/jpeg" };

async function call(args: { book_id: number; include_cover?: boolean | string }) {
  const server = new FakeContentServer({
    info: { libraries: [library], defaultLibraryId: library.id, calibreVersion: aCalibreVersion("9.20.0") },
    books: { [library.id]: [aBook({ id: 8 }), aBook({ id: 9 })] },
    matches: { [library.id]: { [withoutCoverQuery(9)]: [9] } },
    covers: { [coverKey(library.id, 8)]: JPEG },
  });
  const connected = await connectStdio({ pin: "2026-07-28" }, [], { server });
  open.push(connected);
  const result = await connected.client.callTool({ name: "calibre_get_book", arguments: args });
  const blocks = result.content;
  const text = blocks.map((c) => (c.type === "text" ? c.text : "")).join("\n");
  return { result, server, text, images: blocks.filter((c) => c.type === "image") };
}

describe("calibre_get_book: include_cover (#474)", () => {
  it.each([
    { include_cover: "thumbnail", size: "thumbnail" },
    { include_cover: "large", size: "large" },
    { include_cover: true, size: "thumbnail" },
    { include_cover: "true", size: "thumbnail" },
  ])("adds one $size image block for $include_cover", async ({ include_cover, size }) => {
    const { result, server, images } = await call({ book_id: 8, include_cover });
    expect(result.isError).toBeFalsy();
    expect(images).toEqual([IMAGE]);
    expect(server.coverSizes).toEqual([size]);
    expect(result.structuredContent).not.toHaveProperty("cover_image");
  });

  it.each([{}, { include_cover: false }, { include_cover: "false" }])(
    "adds no image and asks for none with %o",
    async (args) => {
      const { result, server, images } = await call({ book_id: 8, ...args });
      expect(result.isError).toBeFalsy();
      expect(images).toEqual([]);
      expect(server.coverCalls).toEqual([]);
    },
  );

  it("says a Book without a cover has none, not as an error", async () => {
    const { result, text, images } = await call({ book_id: 9, include_cover: "thumbnail" });
    expect(result.isError).toBeFalsy();
    expect(images).toEqual([]);
    expect(text).toContain("No cover image: the Book has none");
  });

  it("refuses another word, naming the two allowed values", async () => {
    const { result, text } = await call({ book_id: 8, include_cover: "huge" });
    expect(result.isError).toBe(true);
    expect(text).toContain("include_cover");
    expect(text).toContain("thumbnail");
    expect(text).toContain("large");
  });
});

describe("calibre_get_book: a cover Calibre cannot send (#474)", () => {
  it("says so in the text and still gives the details", async () => {
    const server = new FakeContentServer({
      info: { libraries: [library], defaultLibraryId: library.id, calibreVersion: aCalibreVersion("9.20.0") },
      books: { [library.id]: [aBook({ id: 8 })] },
    });
    server.failCoverWith({ code: "timeout", retryable: true, url: "http://localhost:8080", attempts: 3 });
    const connected = await connectStdio({ pin: "2026-07-28" }, [], { server });
    open.push(connected);
    const result = await connected.client.callTool({
      name: "calibre_get_book",
      arguments: { book_id: 8, include_cover: "thumbnail" },
    });
    expect(result.isError).toBeFalsy();
    expect(result.content).toEqual([
      { type: "text", text: expect.stringContaining("No cover image: Calibre could not send it (timeout)") },
    ]);
  });
});

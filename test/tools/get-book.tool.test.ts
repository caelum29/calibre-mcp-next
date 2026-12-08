// Tool seam: calibre_get_book through the in-memory MCP client, over a FakeContentServer (issue #18).
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { parityGaps } from "../catalog/channel-parity.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { connectStdio, type Connected } from "../helpers.js";

const open: Connected[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
});

async function connect(server: FakeContentServer): Promise<Connected["client"]> {
  const connected = await connectStdio({ pin: "2026-07-28" }, [], { server });
  open.push(connected);
  return connected.client;
}

function textOf(result: { content: { type: string; text?: string }[] }): string {
  return result.content.map((c) => (c.type === "text" ? (c.text ?? "") : "")).join("\n");
}

const myBooks = aLibrary({ id: "My_Books", name: "My Books" });

function shelf(): FakeContentServer {
  const book42 = aBook({
    id: 42,
    uuid: "0d6f0a3e-8a0e-4c1b-9a37-1f2e3d4c5b6a",
    title: "Fluent Python",
    authors: ["Luciano Ramalho", "Guido van Rossum"],
    tags: ["python", "programming"],
    formats: ["EPUB", "PDF"],
    lastModified: "2026-03-01T10:00:00+00:00",
    customFields: [{ key: "#read", name: "Read", datatype: "bool", value: true }],
  });
  return new FakeContentServer({
    info: { libraries: [myBooks], defaultLibraryId: myBooks.id },
    books: { [myBooks.id]: [book42] },
  });
}

describe("calibre_get_book", () => {
  it("shows every Field and both Formats in the text and in structuredContent, a dash for an empty Field", async () => {
    const client = await connect(shelf());
    const result = await client.callTool({ name: "calibre_get_book", arguments: { book_id: 42 } });
    expect(result.isError).toBeFalsy();
    const text = textOf(result);
    expect(text).toBe(
      [
        "Book 42 in Library My_Books: Fluent Python",
        "Authors: Luciano Ramalho, Guido van Rossum",
        "Formats: EPUB, PDF",
        "Series: —",
        "Tags: python, programming",
        "Rating: —",
        "Publisher: —",
        "Published: —",
        "Languages: eng",
        "Identifiers: —",
        "Read (#read): yes",
        "UUID: 0d6f0a3e-8a0e-4c1b-9a37-1f2e3d4c5b6a",
        "Last modified: 2026-03-01T10:00:00+00:00",
        "Open in Calibre: http://localhost:8080/#book_id=42&library_id=My_Books&panel=book_details",
        "Download EPUB: http://localhost:8080/get/EPUB/42/My_Books",
        "Download PDF: http://localhost:8080/get/PDF/42/My_Books",
        "Cover: http://localhost:8080/get/cover/42/My_Books",
        "Data files: —",
        `Widget handle: ${z.object({ widget_handle: z.string() }).parse(result.structuredContent).widget_handle}`,
        "Comments (the Book's description): —",
      ].join("\n"),
    );
    expect(text).not.toContain("undefined");
    expect(result.structuredContent).toMatchObject({
      library_id: "My_Books",
      book: { book_id: 42, formats: ["EPUB", "PDF"], series: null, custom_fields: [{ key: "#read", value: true }] },
    });
    expect(parityGaps(result.structuredContent, text)).toEqual([]);
  });

  it.each([9999, "9999"])(
    "answers an unknown id (%j) with book_not_found and steers to calibre_find_books",
    async (id) => {
      const client = await connect(shelf());
      const result = await client.callTool({ name: "calibre_get_book", arguments: { book_id: id } });
      expect(result.isError).toBe(true);
      expect(textOf(result)).toBe(
        "[book_not_found] Library My_Books has no Book with id 9999. Find the Book with calibre_find_books " +
          "(by title, author or tag) and pass the book_id it gives. If the Book may be in another Library, pass library_id " +
          "as one of the Library IDs calibre_list_libraries gives.",
      );
    },
  );

  it("takes a numeric string id as the number", async () => {
    const client = await connect(shelf());
    const result = await client.callTool({ name: "calibre_get_book", arguments: { book_id: "42" } });
    expect(result.structuredContent).toMatchObject({ book: { book_id: 42, title: "Fluent Python" } });
  });

  it("takes library_id as a display name and answers with snake_case names at every depth", async () => {
    const client = await connect(shelf());
    const result = await client.callTool({
      name: "calibre_get_book",
      arguments: { book_id: 42, library_id: "My Books" },
    });
    expect(result.structuredContent).toMatchObject({
      library_id: "My_Books",
      link: expect.stringContaining("book_id=42"),
      book: {
        book_id: 42,
        last_modified: "2026-03-01T10:00:00+00:00",
        custom_fields: [{ key: "#read", name: "Read", value: true }],
      },
    });
    expect(JSON.stringify(result.structuredContent)).not.toMatch(/"(id|libraryId|lastModified|customFields)":/);
  });

  it("refuses the old id argument with an input error that names book_id", async () => {
    const client = await connect(shelf());
    const result = await client.callTool({ name: "calibre_get_book", arguments: { id: 42 } });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain("book_id");
  });
});

// Tool seam (#1048): calibre_get_book_outline of an EPUB without a table of contents, whose Book text
// ebook-convert made. Its code comments are no sections, and its scene break hides none.
import { afterEach, expect, it } from "vitest";
import { z } from "zod";
import { BOOK_TEXT_SOURCE } from "../../src/app/ports/book-text.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeBookTextSource } from "../fakes/fake-book-text-source.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { connectStdio, type Connected } from "../helpers.js";

const open: Connected[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
});

const myBooks = aLibrary({ id: "My_Books", name: "My Books" });
const EPUB_TEXT = [
  "# One",
  "Run it:",
  "    $ brew update",
  "    # install it",
  "~~~",
  "# Two",
  "The oil.",
  "~~~",
  "# Three",
  "The fog.",
].join("\n\n");

const outlineShape = z.object({
  source: z.string().nullable(),
  sections: z.array(z.object({ char_start: z.number() })),
});

it("lists the chapters of an EPUB without a table of contents, and no comment in its code", async () => {
  const server = new FakeContentServer({
    info: { libraries: [myBooks], defaultLibraryId: myBooks.id },
    books: { [myBooks.id]: [aBook({ id: 42, formats: ["EPUB"] })] },
  });
  const texts = new FakeBookTextSource({ "My_Books/42": { epub: EPUB_TEXT } });
  const connected = await connectStdio({ pin: "2026-07-28" }, [], {
    server,
    providerOverrides: [{ token: BOOK_TEXT_SOURCE, value: texts }],
  });
  open.push(connected);
  const result = await connected.client.callTool({ name: "calibre_get_book_outline", arguments: { book_id: 42 } });
  const { source, sections } = outlineShape.parse(result.structuredContent);
  expect(source).toBe("chapters");
  expect(sections.map((section) => section.char_start)).toEqual([
    0,
    EPUB_TEXT.indexOf("# Two"),
    EPUB_TEXT.indexOf("# Three"),
  ]);
});

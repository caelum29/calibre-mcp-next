// BookTextSource when the Book lookup itself fails: the Content Server error comes back as it is,
// and nothing is downloaded or converted.
import { describe, expect, it } from "vitest";
import { createBookTextSource } from "../../src/app/book-text.js";
import type { ContentServerError } from "../../src/domain/content-server/content-server-error.js";
import { err } from "../../src/domain/kernel/result.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { FakeTextExtractor } from "../fakes/fake-text-extractor.js";
import { FakeFigureSourceReader } from "../fakes/fake-figure-source-reader.js";
import { FakeOutlineSourceReader } from "../fakes/fake-outline-source-reader.js";
import { InMemoryTextCache } from "../fakes/in-memory-text-cache.js";
import { ManualClock } from "../fakes/manual-clock.js";

describe("BookTextSource, Book lookup", () => {
  it("passes on an unreachable Content Server without converting", async () => {
    const shelf = aLibrary({ id: "Shelf" });
    const book = aBook({ formats: ["EPUB"] });
    const server = new FakeContentServer({ info: { libraries: [shelf] }, books: { [shelf.id]: [book] } });
    const unreachable: ContentServerError = { code: "unreachable", retryable: true, url: "http://localhost:8080" };
    server.failWith(unreachable);
    const extractor = new FakeTextExtractor();
    const source = createBookTextSource({
      clock: new ManualClock(),
      server,
      figures: new FakeFigureSourceReader(),
      extractor,
      reader: new FakeOutlineSourceReader(),
      cache: new InMemoryTextCache(),
    });
    expect(await source.bookText({ libraryId: shelf.id, bookId: book.id })).toEqual(err(unreachable));
    expect(extractor.calls).toEqual([]);
  });
});

// The outline sources are best effort (#22 review): when the Format cannot be downloaded again
// after its Book text came from the cache, the chapter detector still gives an Outline.
import { describe, expect, it } from "vitest";
import { getBookOutline } from "../../src/app/book-outline.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeBookTextSource } from "../fakes/fake-book-text-source.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { FakeOutlineSources } from "../fakes/fake-outline-sources.js";

const shelf = aLibrary({ id: "Shelf" });
const prose = "The keeper counted the ships that passed in the night.\n".repeat(20);

describe("getBookOutline, Format download failing", () => {
  it("falls back to the chapter detector instead of failing", async () => {
    const server = new FakeContentServer({
      info: { libraries: [shelf], defaultLibraryId: shelf.id },
      books: { [shelf.id]: [aBook({ id: 7, formats: ["PDF"] })] },
    });
    server.failDownloadWith({ code: "timeout", retryable: true, url: "http://localhost:8080", attempts: 3 });
    const texts = new FakeBookTextSource({ "Shelf/7": { pdf: `Chapter 1\n${prose}Chapter 2\n${prose}` } });
    const result = await getBookOutline({ server, texts, sources: new FakeOutlineSources() }, { id: 7 });
    expect([result.ok && result.value.source, result.ok && result.value.sections.length]).toEqual(["chapters", 2]);
  });
});

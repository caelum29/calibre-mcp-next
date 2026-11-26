// getBookOutline when a call it depends on fails (#22): an unreachable Content Server, and a
// download of the Format that times out after the Book text came from the cache.
import { describe, expect, it } from "vitest";
import { getBookOutline } from "../../src/app/book-outline.js";
import type { ContentServerError } from "../../src/domain/content-server-error.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeBookTextSource } from "../fakes/fake-book-text-source.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { FakeOutlineSources } from "../fakes/fake-outline-sources.js";

const shelf = aLibrary({ id: "Shelf" });
const url = "http://localhost:8080";

function ports() {
  const server = new FakeContentServer({
    info: { libraries: [shelf], defaultLibraryId: shelf.id },
    books: { [shelf.id]: [aBook({ id: 7, formats: ["PDF"] })] },
  });
  const texts = new FakeBookTextSource({ "Shelf/7": { pdf: "Page one.\fPage two." } });
  const sources = new FakeOutlineSources();
  return { server, texts, sources };
}

describe("getBookOutline failures", () => {
  it("passes on an unreachable Content Server", async () => {
    const p = ports();
    const unreachable: ContentServerError = { code: "unreachable", retryable: true, url };
    p.server.failWith(unreachable);
    expect(await getBookOutline(p, { id: 7 })).toEqual({ ok: false, error: unreachable });
  });

  it("passes on a download that times out, without reading an outline", async () => {
    const p = ports();
    const timeout: ContentServerError = { code: "timeout", retryable: true, url, attempts: 3 };
    p.server.failDownloadWith(timeout);
    expect(await getBookOutline(p, { id: 7 })).toEqual({ ok: false, error: timeout });
    expect(p.sources.reads).toEqual([]);
  });
});

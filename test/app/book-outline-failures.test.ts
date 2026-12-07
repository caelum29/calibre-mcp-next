// getBookOutline when a call it depends on fails (#22): an unreachable Content Server.
import { describe, expect, it } from "vitest";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import { getBookOutline } from "../../src/app/book-outline.js";
import { MAX_SECTION_LEVEL } from "../../src/domain/outline/section-depth.js";
import type { ContentServerError } from "../../src/domain/content-server/content-server-error.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeBookTextSource } from "../fakes/fake-book-text-source.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";

const shelf = aLibrary({ id: "Shelf" });
const url = "http://localhost:8080";

function ports() {
  const server = new FakeContentServer({
    info: { libraries: [shelf], defaultLibraryId: shelf.id },
    books: { [shelf.id]: [aBook({ id: 7, formats: ["PDF"] })] },
  });
  const texts = new FakeBookTextSource({ "Shelf/7": { pdf: "Page one.\fPage two." } });
  return { server, libraries: createLibraryResolver({ server }), texts };
}

describe("getBookOutline failures", () => {
  it("passes on an unreachable Content Server", async () => {
    const p = ports();
    const unreachable: ContentServerError = { code: "unreachable", retryable: true, url };
    p.server.failWith(unreachable);
    expect(await getBookOutline(p, { id: 7, maxLevel: MAX_SECTION_LEVEL })).toEqual({ ok: false, error: unreachable });
  });
});

// Tool seam (#959): the two texts of a `timeout` reach the client. A Format download that was still receiving bytes
// when its time ran out points to another Format; one that got no answer keeps the text every read has.
import { afterEach, describe, expect, it } from "vitest";
import { TEXT_CACHE } from "../../src/app/ports/storage.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { InMemoryTextCache } from "../fakes/in-memory-text-cache.js";
import { connectStdio, type Connected } from "../helpers.js";

const open: Connected[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
});

const shelf = aLibrary({ id: "Shelf" });
const url = "http://localhost:8080";

/** What `tool` answers about Book 7 when the download of its PDF fails as a `timeout`. */
async function answerOf(tool: string, stillReceiving: boolean) {
  const server = new FakeContentServer({
    info: { libraries: [shelf], defaultLibraryId: shelf.id },
    books: { [shelf.id]: [aBook({ id: 7, formats: ["PDF"] })] },
  });
  const timeout = { code: "timeout", retryable: true, url, attempts: 1 } as const;
  server.failDownloadWith(stillReceiving ? { ...timeout, stillReceiving } : timeout);
  const connected = await connectStdio({ pin: "2026-07-28" }, [], {
    server,
    providerOverrides: [{ token: TEXT_CACHE, value: new InMemoryTextCache() }],
  });
  open.push(connected);
  return connected.client.callTool({ name: tool, arguments: { book_id: 7 } });
}

describe.each(["calibre_read_book", "calibre_find_isbn"])("%s, a download that took too long", (tool) => {
  it("says the file is large or the connection slow when bytes were still coming", async () => {
    const answer = await answerOf(tool, true);
    expect(answer.isError).toBe(true);
    expect(JSON.stringify(answer.content)).toMatch(/\[timeout\].*did not arrive in time.*another Format/);
  });

  it("says Calibre did not answer when none came", async () => {
    const answer = await answerOf(tool, false);
    expect(JSON.stringify(answer.content)).toMatch(/\[timeout\].*did not answer in time \(1 attempts\)/);
  });
});

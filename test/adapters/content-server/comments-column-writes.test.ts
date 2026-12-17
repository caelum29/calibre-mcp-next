// Seam: calibre_update_book's use-case over the HTTP adapter and the probe's recordings of the Test
// library's `html` column #review (#514, #517). The replay answers a write only when its body is the
// recorded one, so a match proves what was sent: the sanitised value, and "" for a clear.
import { afterEach, describe, expect, it } from "vitest";
import { createContentServerPorts } from "../../../src/adapters/content-server/content-server-writes.js";
import { createCategoryItems } from "../../../src/app/category-items.js";
import { createLibraryResolver } from "../../../src/app/library-resolver.js";
import { updateBook } from "../../../src/app/update-book.js";
import type { CustomValue } from "../../../src/domain/write/book-update.js";
import { startReplayServer, type ReplayServer } from "../../fakes/replay-server.js";

const started: ReplayServer[] = [];
afterEach(async () => {
  await Promise.all(started.splice(0).map((s) => s.close()));
});

async function setReview(id: number, value: CustomValue) {
  const replay = await startReplayServer();
  started.push(replay);
  const { server, writes } = createContentServerPorts({
    serverUrl: replay.url,
    requestTimeoutMs: 1000,
    maxRetries: 0,
    retryBaseDelayMs: 1,
    totalDeadlineMs: 5000,
  });
  const ports = {
    server,
    writes,
    libraries: createLibraryResolver({ server }),
    items: createCategoryItems({ server }),
  };
  const result = await updateBook(ports, {
    id,
    library: "test-library",
    fields: { customFields: { "#review": value } },
  });
  const read = await server.book("test-library", id);
  const stored = read.ok ? read.value?.customFields.find((field) => field.key === "#review")?.value : read;
  return { result, stored };
}

describe("updateBook of the recorded html column #review", () => {
  it("sends the sanitised HTML, and the Book reads back holding it", async () => {
    const { result, stored } = await setReview(32, '<p class="x">A <b>bold</b> claim.</p>');
    expect(result).toMatchObject({
      ok: true,
      value: { bookId: 32, commentsColumns: [{ field: "#review", removed: ["class="] }] },
    });
    expect(stored).toBe("<p>A <b>bold</b> claim.</p>");
  });

  it.each(["", null])("sends %j as a clear, and the Book reads back with no value", async (value) => {
    const { result, stored } = await setReview(38, value);
    expect(result).toMatchObject({ ok: true, value: { bookId: 38, changed: [] } });
    expect(stored).toBeNull();
  });
});

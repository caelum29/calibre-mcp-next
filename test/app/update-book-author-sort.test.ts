// Use-case seam (#524): updateBook sets a Book's author sort, over the Test library fake, whose Book 4
// has a hand-set one. The three rules are Calibre's, probed in #634 (docs/research/write-path.md,
// section 11).
import { describe, expect, it } from "vitest";
import { createCategoryItems } from "../../src/app/category-items.js";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import { updateBook } from "../../src/app/update-book.js";
import type { ContentServerError } from "../../src/domain/content-server/content-server-error.js";
import type { FieldEdits } from "../../src/domain/write/book-update.js";
import type { FakeContentServer } from "../fakes/fake-content-server.js";
import { testLibraryFake } from "../fakes/test-library-fake.js";

const HAND_SET = "Hamilton, Alexander";
const COMPUTED = "Hamilton, Alexander & Jay, John & Madison, James";

const lost: ContentServerError = { code: "write_unconfirmed", retryable: false, url: "http://localhost:8080" };

const update = (server: FakeContentServer, fields: FieldEdits) =>
  updateBook(
    {
      server,
      writes: server,
      libraries: createLibraryResolver({ server }),
      items: createCategoryItems({ server }),
    },
    { id: 4, fields },
  );

async function storedSort(server: FakeContentServer): Promise<string | undefined> {
  const read = await server.book("test-library", 4);
  return read.ok ? read.value?.authorSort : undefined;
}

describe("updateBook writing author_sort (#524)", () => {
  it("lists the old and the new sort, and stores the new one", async () => {
    const server = testLibraryFake();
    const result = await update(server, { authorSort: COMPUTED });
    expect(result).toMatchObject({
      ok: true,
      value: { changed: [{ field: "author_sort", before: HAND_SET, after: COMPUTED }], confirmedByReRead: false },
    });
    expect(await storedSort(server)).toBe(COMPUTED);
  });

  it("stores the sort a call gives with new authors, sending it after them", async () => {
    const server = testLibraryFake();
    const authors = ["Alexander Hamilton", "John Jay"];
    const result = await update(server, { authorSort: "Publius", authors });
    expect(result).toMatchObject({
      ok: true,
      value: {
        changed: [
          { field: "authors", before: [...authors, "James Madison"], after: authors },
          { field: "author_sort", before: HAND_SET, after: "Publius" },
        ],
      },
    });
    // Calibre computes the sort again for new authors, so one sent before them is lost
    expect(Object.keys(server.writes[0]?.changes ?? {})).toEqual(["authors", "author_sort"]);
    expect(await storedSort(server)).toBe("Publius");
  });

  it("confirms a write whose answer was lost by reading the sort back", async () => {
    const server = testLibraryFake();
    server.failNext("setFields", lost, { afterApplying: true });
    expect(await update(server, { authorSort: COMPUTED })).toMatchObject({
      ok: true,
      value: { changed: [{ field: "author_sort", after: COMPUTED }], confirmedByReRead: true },
    });
  });

  it.each(["", "   "])("clears the sort for %j, listed as empty", async (authorSort) => {
    const server = testLibraryFake();
    const result = await update(server, { authorSort });
    expect(result).toMatchObject({
      ok: true,
      value: { changed: [{ field: "author_sort", before: HAND_SET, after: null }] },
    });
    expect(await storedSort(server)).toBeUndefined();
  });

  it("confirms a clear whose answer was lost by the re-read", async () => {
    const server = testLibraryFake();
    server.failNext("setFields", lost, { afterApplying: true });
    expect(await update(server, { authorSort: "" })).toMatchObject({
      ok: true,
      value: { changed: [{ field: "author_sort", after: null }], confirmedByReRead: true },
    });
  });

  it("writes a run of whitespace as one space, with the ends trimmed, as Calibre stores it", async () => {
    const server = testLibraryFake();
    await update(server, { authorSort: "  Hamilton,\r\n\t Alexander   & Jay, John " });
    expect(server.writes[0]?.changes).toEqual({ author_sort: "Hamilton, Alexander & Jay, John" });
  });

  it("lists no Field when the value differs from the stored one only in whitespace", async () => {
    const result = await update(testLibraryFake(), { authorSort: ` ${HAND_SET}\n` });
    expect(result).toMatchObject({ ok: true, value: { changed: [] } });
  });
});

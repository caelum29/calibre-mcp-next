// Use-case seam (#1021): a Comments write over a FakeContentServer answering as Calibre 9.21 and as 9.22
// do. 9.22 answers set-fields with the HTML re-written while it stores what was sent, so the report must
// compare and show the stored value.
import { describe, expect, it } from "vitest";
import { createCategoryItems } from "../../src/app/category-items.js";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import { updateBook } from "../../src/app/update-book.js";
import type { CustomField } from "../../src/domain/book/book.js";
import { untrustedFence } from "../../src/domain/book-text/untrusted-fence.js";
import { formatBookUpdate, type BookUpdate, type FieldEdits } from "../../src/domain/write/book-update.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";

const testLibrary = aLibrary({ id: "test-library", name: "test-library" });
const fence = untrustedFence("0123abcd");

const QUOTED = "<p>She said &quot;no&quot;.</p>";
const SPACED = "<p>Fish &amp; chips&nbsp;now</p>";

const column = (key: string, value: string): CustomField => ({ key, name: key, datatype: "comments", value });

/** The result of setting `fields` on Book 7, which holds `old` as its Comments and in each html column. */
async function updated(calibre: "9.21" | "9.22", old: string, fields: FieldEdits): Promise<BookUpdate> {
  const book = aBook({
    id: 7,
    title: "A Christmas Carol",
    comments: old,
    // `#plot` does not say how it is interpreted: html, Calibre's default
    customFields: [{ ...column("#review", old), interpretAs: "html" }, column("#plot", old)],
  });
  const server = new FakeContentServer({
    info: { libraries: [testLibrary], defaultLibraryId: testLibrary.id },
    books: { [testLibrary.id]: [book] },
    calibre,
  });
  const ports = {
    server,
    writes: server,
    libraries: createLibraryResolver({ server }),
    items: createCategoryItems({ server }),
  };
  const result = await updateBook(ports, { id: 7, library: testLibrary.id, fields });
  if (!result.ok) throw new Error(`refused: ${JSON.stringify(result.error)}`);
  return result.value;
}

const everywhere = (value: string): FieldEdits => ({
  comments: value,
  customFields: { "#review": value, "#plot": value },
});

describe.each(["9.21", "9.22"] as const)("updateBook over Calibre %s", (calibre) => {
  it.each([QUOTED, SPACED])("reports no change for %j, which the Book already holds", async (value) => {
    const update = await updated(calibre, value, everywhere(value));
    expect(update.changed).toEqual([]);
    expect(update).not.toHaveProperty("lostMarkup");
    expect(update.commentsColumns).toEqual([{ field: "#review" }, { field: "#plot" }]);
    expect(formatBookUpdate(update, fence)).toBe(
      "Updated Book 7 in Library test-library: A Christmas Carol. No Field changed: each already held the value asked for.",
    );
  });

  it("reports the length and the start of the stored value after a change", async () => {
    const stored = "<p>A &quot;short&quot;&nbsp;tale.</p>";
    const update = await updated(calibre, "<p>Old.</p>", everywhere(stored));
    expect(update.changed).toEqual(
      ["comments", "#review", "#plot"].map((field) => ({ field, before: "<p>Old.</p>", after: stored })),
    );
    expect(formatBookUpdate(update, fence)).toContain(`- comments: 11 chars → 37 chars ("${stored}")`);
    expect(formatBookUpdate(update, fence)).toContain(`- #review: 11 chars → 37 chars ("${stored}")`);
  });

  it("reports none after a clear", async () => {
    const update = await updated(calibre, QUOTED, everywhere(""));
    expect(update.changed).toEqual(
      ["comments", "#review", "#plot"].map((field) => ({ field, before: QUOTED, after: null })),
    );
  });

  it("names only the markup that is gone from the stored value", async () => {
    const old = "<h2>Plot</h2><p>She said &quot;no&quot;.</p><script>track()</script>";
    const update = await updated(calibre, old, everywhere(QUOTED));
    expect(update.lostMarkup).toEqual(["h2", "script"]);
    expect(update.commentsColumns).toEqual(
      ["#review", "#plot"].map((field) => ({ field, lostMarkup: ["h2", "script"] })),
    );
  });
});

describe("updateBook over Calibre 9.22, a column that is not HTML", () => {
  it("reads another column from the answer: a series column stores the name without its number", async () => {
    const book = aBook({ id: 7, customFields: [{ key: "#saga", name: "Saga", datatype: "series", value: "Old" }] });
    const server = new FakeContentServer({
      info: { libraries: [testLibrary], defaultLibraryId: testLibrary.id },
      books: { [testLibrary.id]: [book] },
      calibre: "9.22",
    });
    const ports = {
      server,
      writes: server,
      libraries: createLibraryResolver({ server }),
      items: createCategoryItems({ server }),
    };
    const fields = { customFields: { "#saga": "Classics [2]" } };
    const result = await updateBook(ports, { id: 7, library: testLibrary.id, fields });
    expect(result.ok && result.value.changed).toEqual([{ field: "#saga", before: "Old", after: "Classics" }]);
  });
});

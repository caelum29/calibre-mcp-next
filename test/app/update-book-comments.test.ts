// Use-case seam (#515, ADR-0049): a Book's Comments set from HTML over FakeContentServer. The value is
// sanitised and what was removed named; "" or whitespace clears; a write and a clear whose answer was
// lost are read back by ADR-0027; a value with calibre_get_book's cut mark, or one the sanitiser
// reduces to nothing, is refused before anything is read or written.
import { describe, expect, it } from "vitest";
import { createCategoryItems } from "../../src/app/category-items.js";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import { updateBook } from "../../src/app/update-book.js";
import { shownLongText } from "../../src/domain/book/long-text.js";
import type { Book } from "../../src/domain/book/book.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";

const testLibrary = aLibrary({ id: "test-library", name: "test-library" });
const url = "http://localhost:8080";

const RICH = "<h2>Plot</h2><p>A <b>ghost</b> story in <i>London</i>.</p>";

/** test-library holding Book 7, with these Comments or none. */
function shelf(comments?: string): FakeContentServer {
  const book = aBook({ id: 7, title: "A Christmas Carol", authors: ["Charles Dickens"] });
  return new FakeContentServer({
    info: { libraries: [testLibrary], defaultLibraryId: testLibrary.id },
    books: { [testLibrary.id]: [comments === undefined ? book : { ...book, comments }] },
  });
}

const over = (server: FakeContentServer) => ({
  server,
  writes: server,
  libraries: createLibraryResolver({ server }),
  items: createCategoryItems({ server }),
});

const update = (server: FakeContentServer, comments: string) =>
  updateBook(over(server), { id: 7, library: testLibrary.id, fields: { comments } });

async function stored(server: FakeContentServer): Promise<Book | undefined> {
  const read = await server.book(testLibrary.id, 7);
  return read.ok ? read.value : undefined;
}

/** The next write reaches Calibre and its answer is lost (ADR-0027). */
function loseNextAnswer(server: FakeContentServer): FakeContentServer {
  server.failNext("setFields", { code: "write_unconfirmed", retryable: false, url }, { afterApplying: true });
  return server;
}

describe("updateBook with comments", () => {
  it("writes the sanitised HTML and stores it", async () => {
    const server = shelf(RICH);
    await update(server, '<p class="description">A <b>short</b> tale.</p><img src="cover.jpg">');
    expect(server.writes.map((w) => w.changes)).toEqual([{ comments: "<p>A <b>short</b> tale.</p>" }]);
    expect((await stored(server))?.comments).toBe("<p>A <b>short</b> tale.</p>");
  });

  it("reports the Comments before and after as the diff shows any Field, and names what the sanitiser removed", async () => {
    const result = await update(shelf(RICH), '<p class="description">A <b>short</b> tale.</p><img src="cover.jpg">');
    expect(result).toEqual({
      ok: true,
      value: {
        libraryId: "test-library",
        bookId: 7,
        title: "A Christmas Carol",
        changed: [{ field: "comments", before: RICH, after: "<p>A <b>short</b> tale.</p>" }],
        commentsRemoved: ["class=", "<img>"],
        lostMarkup: ["h2", "i"],
        confirmedByReRead: false,
      },
    });
  });

  it("writes plain text as a paragraph and names nothing when nothing was removed", async () => {
    const server = shelf();
    const result = await update(server, "A short tale.");
    expect(server.writes.map((w) => w.changes)).toEqual([{ comments: "<p>A short tale.</p>" }]);
    expect(result.ok && result.value).not.toHaveProperty("commentsRemoved");
  });

  it.each(["", "  \n\t "])("clears the Comments for %j", async (value) => {
    const server = shelf(RICH);
    const result = await update(server, value);
    expect(server.writes.map((w) => w.changes)).toEqual([{ comments: "" }]);
    expect((await stored(server))?.comments).toBeUndefined();
    expect(result.ok && result.value.changed).toEqual([{ field: "comments", before: RICH, after: null }]);
  });

  it("lists no change when the Comments already held the value asked for", async () => {
    const result = await update(shelf("<p>Same <b>text</b>.</p>"), "<p>Same <b>text</b>.</p>");
    expect(result.ok && result.value.changed).toEqual([]);
  });

  it("reports a write whose answer was lost as done when one read shows the new Comments", async () => {
    const result = await update(loseNextAnswer(shelf(RICH)), "<p>A short tale.</p>");
    expect(result).toMatchObject({
      ok: true,
      value: { confirmedByReRead: true, changed: [{ field: "comments", after: "<p>A short tale.</p>" }] },
    });
  });

  it("reports a clear whose answer was lost as done when one read shows no Comments", async () => {
    const result = await update(loseNextAnswer(shelf(RICH)), "");
    expect(result).toMatchObject({ ok: true, value: { confirmedByReRead: true } });
  });

  it.each([
    ["the view", { full: false }],
    ["full_comments", { full: true }],
  ])(
    "refuses a value that holds the cut mark calibre_get_book gives %s, before anything is written",
    async (_view, view) => {
      const shownCut = shownLongText(`<p>${"word ".repeat(7000)}</p>`, "html", view) ?? "";
      const server = shelf(RICH);
      const result = await update(server, shownCut);
      expect(result).toEqual({ ok: false, error: { code: "invalid_input", reason: "cut_comments" } });
      expect(server.writes).toEqual([]);
    },
  );

  it("refuses a value the sanitiser reduces to nothing, naming what it removed, rather than clear the Comments", async () => {
    const server = shelf(RICH);
    const result = await update(server, "<script>alert(1)</script>");
    expect(result).toEqual({
      ok: false,
      error: { code: "invalid_input", reason: "empty_comments", removed: ["<script>"] },
    });
    expect(server.writes).toEqual([]);
  });
});

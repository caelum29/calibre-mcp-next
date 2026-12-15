// Use-case seam (#515, ADR-0045): a Book's Comments set from Markdown over FakeContentServer. The write
// and the clear, each read back by ADR-0027 when the answer is lost, the cut mark refused before
// anything is read, and the diff: the old Comments as the Markdown view, the new as its length and
// start, and the markup the view does not show named.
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

const RICH =
  "<h2>Plot</h2><p>A <b>ghost</b> story in <i>London</i>.</p><table><tr><td>Year</td><td>1843</td></tr></table>";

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

const update = (server: FakeContentServer, commentsMd: string) =>
  updateBook(over(server), { id: 7, library: testLibrary.id, fields: { commentsMd } });

async function stored(server: FakeContentServer): Promise<Book | undefined> {
  const read = await server.book(testLibrary.id, 7);
  return read.ok ? read.value : undefined;
}

/** The next write reaches Calibre and its answer is lost (ADR-0027). */
function loseNextAnswer(server: FakeContentServer): FakeContentServer {
  server.failNext("setFields", { code: "write_unconfirmed", retryable: false, url }, { afterApplying: true });
  return server;
}

describe("updateBook with comments_md", () => {
  it("writes the Markdown as HTML that starts with <", async () => {
    const server = shelf(RICH);
    await update(server, "A short **tale**.");
    expect(server.writes.map((w) => w.changes)).toEqual([{ comments: "<p>A short <b>tale</b>.</p>" }]);
    expect((await stored(server))?.comments).toBe("<p>A short <b>tale</b>.</p>");
  });

  it("reports the old Comments as the Markdown view and the new by length and start, naming the markup lost", async () => {
    const result = await update(shelf(RICH), "A short **tale**.");
    expect(result).toEqual({
      ok: true,
      value: {
        libraryId: "test-library",
        bookId: 7,
        title: "A Christmas Carol",
        changed: [],
        comments: {
          before: "Plot\nA **ghost** story in *London*.\nYear1843",
          beforeChars: 44,
          afterChars: 17,
          afterStart: "A short **tale**.",
          lostMarkup: ["h2", "table"],
        },
        confirmedByReRead: false,
      },
    });
  });

  it("names an image of the old Comments as markup lost", async () => {
    const result = await update(shelf('<p><img src="cover.jpg"></p><p>Text</p>'), "New text.");
    expect(result.ok && result.value.comments?.lostMarkup).toEqual(["img"]);
  });

  it("shows no old Comments for a Book that had none", async () => {
    const result = await update(shelf(), "New text.");
    expect(result.ok && result.value.comments).toEqual({
      before: null,
      beforeChars: 0,
      afterChars: 9,
      afterStart: "New text.",
      lostMarkup: [],
    });
  });

  it("cuts the new Comments' start at 120 chars", async () => {
    const result = await update(shelf(), `${"a".repeat(150)} end`);
    expect(result.ok && result.value.comments).toMatchObject({ afterChars: 154, afterStart: "a".repeat(120) });
  });

  it.each(["", "  \n\t "])("clears the Comments for %j", async (markdown) => {
    const server = shelf(RICH);
    const result = await update(server, markdown);
    expect(server.writes.map((w) => w.changes)).toEqual([{ comments: "" }]);
    expect((await stored(server))?.comments).toBeUndefined();
    expect(result.ok && result.value.comments).toMatchObject({ beforeChars: 44, afterChars: 0, afterStart: "" });
  });

  it("lists no Comments change when they already held the value asked for", async () => {
    const result = await update(shelf("<p>Same <b>text</b>.</p>"), "Same **text**.");
    expect(result.ok && [result.value.changed, result.value.comments]).toEqual([[], undefined]);
  });

  it("reports a write whose answer was lost as done when one read shows the new Comments", async () => {
    const result = await update(loseNextAnswer(shelf(RICH)), "A short **tale**.");
    expect(result).toMatchObject({ ok: true, value: { confirmedByReRead: true, comments: { afterChars: 17 } } });
  });

  it("reports a clear whose answer was lost as done when one read shows no Comments", async () => {
    const result = await update(loseNextAnswer(shelf(RICH)), "");
    expect(result).toMatchObject({ ok: true, value: { confirmedByReRead: true, comments: { afterChars: 0 } } });
  });

  it("refuses Markdown that holds calibre_get_book's cut mark, before anything is read or written", async () => {
    const link = `${url}/#book_id=7&library_id=test-library&panel=book_details`;
    const shownCut = shownLongText(`<p>${"word ".repeat(1500)}</p>`, "html", link) ?? "";
    const server = shelf(RICH);
    const result = await update(server, shownCut);
    expect(result).toEqual({ ok: false, error: { code: "invalid_input", reason: "cut_comments" } });
    expect(server.writes).toEqual([]);
  });
});

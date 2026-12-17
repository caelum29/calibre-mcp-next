// Use-case seam (#517, ADR-0049): custom columns of datatype comments set over FakeContentServer, one
// per form Calibre interprets them in. An html column goes through the Comments sanitiser, long-text
// and short-text are written as given, a markdown one is refused, and the diff is the Comments' diff.
import { describe, expect, it } from "vitest";
import { createCategoryItems } from "../../src/app/category-items.js";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import { updateBook } from "../../src/app/update-book.js";
import type { Book, CustomField } from "../../src/domain/book/book.js";
import { shownLongText, type LongTextForm } from "../../src/domain/book/long-text.js";
import { untrustedFence, UNTRUSTED_FENCE_LEGEND } from "../../src/domain/book-text/untrusted-fence.js";
import {
  formatBookUpdate,
  type BookUpdate,
  type CustomValue,
  type FieldEdits,
} from "../../src/domain/write/book-update.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";

const testLibrary = aLibrary({ id: "test-library", name: "test-library" });
const url = "http://localhost:8080";
const fence = untrustedFence("0123abcd");

const OLD = '<p>Five staves.</p><table><tr><td>1843</td></tr></table><img src="cover.jpg">';

const column = (key: string, value: string | null, interpretAs?: LongTextForm): CustomField => ({
  key,
  name: key,
  datatype: "comments",
  value,
  ...(interpretAs && { interpretAs }),
});

/** test-library holding Book 7, with one comments column per form, each holding OLD. */
function shelf(): FakeContentServer {
  const book = aBook({
    id: 7,
    title: "A Christmas Carol",
    authors: ["Charles Dickens"],
    comments: "<p>The blurb.</p>",
    customFields: [
      column("#review", OLD, "html"),
      column("#plot", OLD),
      column("#notes", OLD, "long-text"),
      column("#hook", OLD, "short-text"),
      column("#essay", OLD, "markdown"),
    ],
  });
  return new FakeContentServer({
    info: { libraries: [testLibrary], defaultLibraryId: testLibrary.id },
    books: { [testLibrary.id]: [book] },
  });
}

const over = (server: FakeContentServer) => ({
  server,
  writes: server,
  libraries: createLibraryResolver({ server }),
  items: createCategoryItems({ server }),
});

const update = (server: FakeContentServer, fields: FieldEdits) =>
  updateBook(over(server), { id: 7, library: testLibrary.id, fields });

const set = (server: FakeContentServer, key: string, value: CustomValue) =>
  update(server, { customFields: { [key]: value } });

async function updated(fields: FieldEdits): Promise<BookUpdate> {
  const result = await update(shelf(), fields);
  if (!result.ok) throw new Error(`refused: ${JSON.stringify(result.error)}`);
  return result.value;
}

async function storedValue(server: FakeContentServer, key: string): Promise<CustomField["value"] | undefined> {
  const read = await server.book(testLibrary.id, 7);
  const book: Book | undefined = read.ok ? read.value : undefined;
  return book?.customFields.find((field) => field.key === key)?.value;
}

describe("updateBook with a comments column Calibre interprets as html", () => {
  it.each(["#review", "#plot"])("writes %s as sanitised HTML", async (key) => {
    const server = shelf();
    await set(server, key, '<p class="x">A <b>short</b> tale.</p><img src="c.jpg">');
    expect(server.writes.map((w) => w.changes)).toEqual([{ [key]: "<p>A <b>short</b> tale.</p>" }]);
    expect(await storedValue(server, key)).toBe("<p>A <b>short</b> tale.</p>");
  });

  it("reports the diff, what the sanitiser removed and the markup the old value held", async () => {
    const result = await set(shelf(), "#review", '<p class="x">A <b>short</b> tale.</p><img src="c.jpg">');
    expect(result).toEqual({
      ok: true,
      value: {
        libraryId: "test-library",
        bookId: 7,
        title: "A Christmas Carol",
        changed: [{ field: "#review", before: OLD, after: "<p>A <b>short</b> tale.</p>" }],
        commentsColumns: [{ field: "#review", removed: ["class=", "<img>"], lostMarkup: ["table", "tr", "td", "img"] }],
        confirmedByReRead: false,
      },
    });
  });

  it("writes the text of the result as the Comments' diff, under the column's name", async () => {
    const update = await updated({
      customFields: { "#review": '<p class="x">A <b>short</b> tale.</p><img src="c.jpg">' },
    });
    expect(formatBookUpdate(update, fence)).toBe(
      [
        "Updated Book 7 in Library test-library: A Christmas Carol. Changed: #review.",
        `- #review: 77 chars → 27 chars ("<p>A <b>short</b> tale.</p>")`,
        "The sanitiser removed from #review: class=, <img>.",
        "The new #review lacks markup the old value held: table, tr, td, img.",
        UNTRUSTED_FENCE_LEGEND,
        "#review before this write:",
        fence.wrap(OLD),
      ].join("\n"),
    );
  });

  it("refuses a value the sanitiser reduces to nothing, naming the column", async () => {
    const server = shelf();
    const result = await set(server, "#review", "<script>alert(1)</script>");
    expect(result).toEqual({
      ok: false,
      error: {
        code: "invalid_input",
        reason: "empty_comments",
        field: "#review",
        removed: ["<script>"],
        libraryId: "test-library",
      },
    });
    expect(server.writes).toEqual([]);
  });
});

describe.each(["#notes", "#hook"])("updateBook with the plain comments column %s", (key) => {
  it.each(["Line one\nLine two", "a <b>tag</b> & more", "<script>kept</script>"])(
    "writes %j as given",
    async (value) => {
      const server = shelf();
      await set(server, key, value);
      expect(server.writes.map((w) => w.changes)).toEqual([{ [key]: value }]);
    },
  );

  it("shows the old value fenced and names no lost markup", async () => {
    const update = await updated({ customFields: { [key]: "Read it in December." } });
    expect(update.commentsColumns).toEqual([{ field: key }]);
    expect(formatBookUpdate(update, fence)).toBe(
      [
        `Updated Book 7 in Library test-library: A Christmas Carol. Changed: ${key}.`,
        `- ${key}: 77 chars → 20 chars ("Read it in December.")`,
        UNTRUSTED_FENCE_LEGEND,
        `${key} before this write:`,
        fence.wrap(OLD),
      ].join("\n"),
    );
  });
});

describe("updateBook with a comments column Calibre interprets as markdown", () => {
  it.each(["**Dense**", "", null])("refuses %j before any write", async (value) => {
    const server = shelf();
    const result = await set(server, "#essay", value);
    expect(result).toEqual({
      ok: false,
      error: { code: "invalid_input", reason: "markdown_column", field: "#essay", libraryId: "test-library" },
    });
    expect(server.writes).toEqual([]);
  });

  it("leaves it out of the columns a call may set", async () => {
    const result = await set(shelf(), "#genre", "x");
    expect(result).toMatchObject({
      ok: false,
      error: { reason: "unknown_custom_field", known: ["#review", "#plot", "#notes", "#hook"] },
    });
  });
});

describe("updateBook with a comments column, as with the built-in Comments", () => {
  it.each(["#review", "#notes", "#hook"].flatMap((key) => ["", "  \n\t ", null].map((value) => [key, value] as const)))(
    "clears %s for %j",
    async (key, value) => {
      const server = shelf();
      const result = await set(server, key, value);
      expect(server.writes.map((w) => w.changes)).toEqual([{ [key]: "" }]);
      expect(await storedValue(server, key)).toBeNull();
      expect(result.ok && result.value.changed).toEqual([{ field: key, before: OLD, after: null }]);
    },
  );

  const cutCases = ["#review", "#notes", "#hook"].flatMap((key) => [
    [key, "the view", { full: false }] as const,
    [key, "full_comments", { full: true }] as const,
  ]);
  it.each(cutCases)("refuses a value of %s that holds the cut mark of %s", async (key, _name, view) => {
    const server = shelf();
    const result = await set(server, key, shownLongText(`<p>${"word ".repeat(7000)}</p>`, "html", view));
    expect(result).toEqual({
      ok: false,
      error: { code: "invalid_input", reason: "cut_comments", field: key, libraryId: "test-library" },
    });
    expect(server.writes).toEqual([]);
  });

  it.each([5, true, ["a", "b"]])("refuses %j, which is not text", async (value) => {
    const server = shelf();
    const result = await set(server, "#notes", value);
    expect(result).toEqual({
      ok: false,
      error: { code: "invalid_input", reason: "column_not_text", field: "#notes", value, libraryId: "test-library" },
    });
    expect(server.writes).toEqual([]);
  });

  it.each([
    ["#review", "<p>A short tale.</p>"],
    ["#notes", "A short tale."],
    ["#review", ""],
  ])("reports a write of %s to %j whose answer was lost as done when one read shows it", async (key, value) => {
    const server = shelf();
    server.failNext("setFields", { code: "write_unconfirmed", retryable: false, url }, { afterApplying: true });
    expect(await set(server, key, value)).toMatchObject({ ok: true, value: { confirmedByReRead: true } });
  });

  it("adds nothing about comments columns to a call that sets none", async () => {
    const update = await updated({ tags: ["classic"] });
    expect(update).not.toHaveProperty("commentsColumns");
  });

  it("shows the Comments and a column a call set together, each fenced under its own name", async () => {
    const update = await updated({ comments: "<p>New.</p>", customFields: { "#notes": "Short." } });
    expect(formatBookUpdate(update, fence)).toBe(
      [
        "Updated Book 7 in Library test-library: A Christmas Carol. Changed: comments, #notes.",
        `- comments: 17 chars → 11 chars ("<p>New.</p>")`,
        `- #notes: 77 chars → 6 chars ("Short.")`,
        UNTRUSTED_FENCE_LEGEND,
        "Comments before this write:",
        fence.wrap("<p>The blurb.</p>"),
        "#notes before this write:",
        fence.wrap(OLD),
      ].join("\n"),
    );
  });

  it("never puts the old value in a text written without a fence", async () => {
    const update = await updated({ customFields: { "#notes": "Short." } });
    expect(formatBookUpdate(update)).not.toContain("Five staves");
  });
});

describe("updateBook with a comments column beside another Field", () => {
  it("shows the other Field's diff as its value, not as long text", async () => {
    const update = await updated({ tags: ["classic"], customFields: { "#notes": "Short." } });
    expect(formatBookUpdate(update, fence)).toContain('- tags: [] → ["classic"]\n');
  });
});

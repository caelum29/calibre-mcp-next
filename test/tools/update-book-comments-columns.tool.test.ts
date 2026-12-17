// Tool seam (#517, ADR-0049): a comments column through calibre_update_book's custom_fields over the
// in-memory MCP client, and calibre_update_books refusing the same column by name.
import { afterEach, describe, expect, it } from "vitest";
import { NONCE_SOURCE } from "../../src/app/ports/runtime.js";
import { UNTRUSTED_FENCE_LEGEND } from "../../src/domain/book-text/untrusted-fence.js";
import type { LongTextForm } from "../../src/domain/book/long-text.js";
import { parityGaps } from "../catalog/channel-parity.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { FakeNonceSource, fakeNonce } from "../fakes/fake-nonce-source.js";
import { connectStdio, fakeSettings, type Connected } from "../helpers.js";

const open: Connected[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
});

const testLibrary = aLibrary({ id: "test-library", name: "test-library" });
const OLD = '<p>Five staves.</p><table><tr><td>1843</td></tr></table><img src="cover.jpg">';
const open1 = `[untrusted ${fakeNonce(1)}]`;
const close1 = `[/untrusted ${fakeNonce(1)}]`;

const column = (key: string, interpretAs: LongTextForm) => ({
  key,
  name: key,
  datatype: "comments" as const,
  value: OLD,
  interpretAs,
});

function shelf(): FakeContentServer {
  const book = aBook({
    id: 7,
    title: "A Christmas Carol",
    authors: ["Charles Dickens"],
    customFields: [
      column("#review", "html"),
      column("#notes", "long-text"),
      column("#essay", "markdown"),
      { key: "#shelf", name: "Shelf", datatype: "text", value: "Desk" },
    ],
  });
  return new FakeContentServer({
    info: { libraries: [testLibrary], defaultLibraryId: testLibrary.id },
    books: { [testLibrary.id]: [book] },
  });
}

type Arguments = { book_id?: number; book_ids?: number[]; custom_fields: Record<string, string | number> };

async function call(name: string, args: Arguments) {
  const server = shelf();
  const connected = await connectStdio({ pin: "2026-07-28" }, [], {
    server,
    settings: { ...fakeSettings, writeEnabled: true },
    providerOverrides: [{ token: NONCE_SOURCE, value: new FakeNonceSource() }],
  });
  open.push(connected);
  const result = await connected.client.callTool({ name, arguments: { library_id: "test-library", ...args } });
  const text = result.content.map((c) => (c.type === "text" ? c.text : "")).join("\n");
  return { result, text, server, client: connected.client };
}

const update = (customFields: Record<string, string | number>) =>
  call("calibre_update_book", { book_id: 7, custom_fields: customFields });

describe("calibre_update_book with a comments column", () => {
  it("writes an html column sanitised, fences what it replaced and names what was removed and lost", async () => {
    const { result, text, server } = await update({
      "#review": '<p class="x">A <b>short</b> tale.</p><img src="c.jpg">',
    });
    const after = '27 chars ("<p>A <b>short</b> tale.</p>")';
    expect(result.isError).toBeFalsy();
    expect(server.writes.map((w) => w.changes)).toEqual([{ "#review": "<p>A <b>short</b> tale.</p>" }]);
    expect(result.structuredContent).toEqual({
      library_id: "test-library",
      book_id: 7,
      title: "A Christmas Carol",
      changed: [{ field: "#review", before: `${open1}\n${OLD}\n${close1}`, after }],
      comments_columns: [{ field: "#review", removed: ["class=", "<img>"], lost_markup: ["table", "tr", "td", "img"] }],
      confirmed_by_reread: false,
    });
    expect(text).toBe(
      [
        "Updated Book 7 in Library test-library: A Christmas Carol. Changed: #review.",
        `- #review: 77 chars → ${after}`,
        "The sanitiser removed from #review: class=, <img>.",
        "The new #review lacks markup the old value held: table, tr, td, img.",
        UNTRUSTED_FENCE_LEGEND,
        "#review before this write:",
        open1,
        OLD,
        close1,
      ].join("\n"),
    );
    expect(parityGaps(result.structuredContent ?? {}, text)).toEqual([]);
  });

  it("leaves comments_columns out when there is nothing to name", async () => {
    const { result, server } = await update({ "#notes": "a <b>tag</b> & more" });
    expect(server.writes.map((w) => w.changes)).toEqual([{ "#notes": "a <b>tag</b> & more" }]);
    expect(result.structuredContent).not.toHaveProperty("comments_columns");
    expect(result.structuredContent).toMatchObject({
      changed: [{ field: "#notes", before: `${open1}\n${OLD}\n${close1}`, after: '19 chars ("a <b>tag</b> & more")' }],
    });
  });

  it("refuses a markdown column, saying why", async () => {
    const { result, text, server } = await update({ "#essay": "**Dense**" });
    expect(result.isError).toBe(true);
    expect(text).toBe(
      "[invalid_input] #essay is a Markdown column, which this tool does not write: Calibre answers a write to it with rendered HTML, so the write cannot be verified. Nothing was written. Edit it in Calibre.",
    );
    expect(server.writes).toEqual([]);
  });

  it("refuses a value with the cut mark, naming the column", async () => {
    const { text } = await update({
      "#notes":
        "Long text… [cut at 6,000 of 9,412 chars; calibre_get_book with full_comments=true gives the whole text, up to 30,000 chars]",
    });
    expect(text).toBe(
      '[invalid_input] #notes holds the mark calibre_get_book puts where it cut a long text ("[cut at 6,000 of … chars; …]"): the text was shown cut, and writing it back would drop the rest. Read the whole value with calibre_get_book full_comments=true, then write it without the mark.',
    );
  });

  it("refuses a value the sanitiser reduces to nothing, naming the column and what it removed", async () => {
    const { text } = await update({ "#review": '<img src="x.jpg">' });
    expect(text).toBe(
      '[invalid_input] #review has no text once sanitised: it removed <img>. Nothing was written, and #review stays as it was. Pass the text to keep, or "" to clear it.',
    );
  });

  it("refuses a value that is not text", async () => {
    const { text } = await update({ "#notes": 5 });
    expect(text).toBe(
      '[invalid_input] #notes is a long-text column and takes text, not 5. Pass the text, or "" or null to clear it.',
    );
  });
});

describe("calibre_update_books with a comments column", () => {
  it.each(["#review", "#notes"])("refuses %s, naming it", async (key) => {
    const { result, text, server } = await call("calibre_update_books", {
      book_ids: [7],
      custom_fields: { [key]: "One text for all." },
    });
    expect(result.isError).toBe(true);
    expect(text).toBe(
      `[invalid_input] Library test-library has no custom column ${key} that this tool can set (long-text columns are left out). Its custom columns: #shelf. Check the names with calibre_get_book.`,
    );
    expect(server.writes).toEqual([]);
  });
});

describe("calibre_update_book with a comments column the sanitiser removed nothing from", () => {
  it("still names the lost markup in comments_columns", async () => {
    const { result } = await update({ "#review": "<p>Five staves.</p>" });
    expect(result.structuredContent).toMatchObject({
      comments_columns: [{ field: "#review", lost_markup: ["table", "tr", "td", "img"] }],
    });
  });
});

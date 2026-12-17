// Tool seam (#515, ADR-0049): comments through the in-memory MCP client. calibre_update_book writes
// the sanitised HTML and names what the sanitiser removed, in the text and in structuredContent;
// calibre_update_books takes the name only to refuse it with a steer to calibre_update_book.
import { afterEach, describe, expect, it } from "vitest";
import { NONCE_SOURCE } from "../../src/app/ports/runtime.js";
import { UNTRUSTED_FENCE_LEGEND } from "../../src/domain/book-text/untrusted-fence.js";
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

const RICH = "<h2>Plot</h2><p>A <b>ghost</b> story in <i>London</i>.</p>";

function shelf(): FakeContentServer {
  const book7 = aBook({ id: 7, title: "A Christmas Carol", authors: ["Charles Dickens"] });
  return new FakeContentServer({
    info: { libraries: [testLibrary], defaultLibraryId: testLibrary.id },
    books: { [testLibrary.id]: [{ ...book7, comments: RICH }] },
  });
}

async function connect(server: FakeContentServer): Promise<Connected["client"]> {
  const connected = await connectStdio({ pin: "2026-07-28" }, [], {
    server,
    settings: { ...fakeSettings, writeEnabled: true },
    providerOverrides: [{ token: NONCE_SOURCE, value: new FakeNonceSource() }],
  });
  open.push(connected);
  return connected.client;
}

function textOf(result: { content: { type: string; text?: string }[] }): string {
  return result.content.map((c) => (c.type === "text" ? (c.text ?? "") : "")).join("\n");
}

describe("calibre_update_book with comments", () => {
  it("writes the sanitised Comments and names what was removed, in the text and in structuredContent", async () => {
    const server = shelf();
    const client = await connect(server);
    const result = await client.callTool({
      name: "calibre_update_book",
      arguments: {
        book_id: 7,
        library_id: "test-library",
        comments: '<p class="description">A <b>short</b> tale.</p><img src="cover.jpg">',
      },
    });
    expect(result.isError).toBeFalsy();
    expect(server.writes.map((w) => w.changes)).toEqual([{ comments: "<p>A <b>short</b> tale.</p>" }]);
    expect(result.structuredContent).toEqual({
      library_id: "test-library",
      book_id: 7,
      title: "A Christmas Carol",
      changed: [
        {
          field: "comments",
          before: `[untrusted ${fakeNonce(1)}]\n${RICH}\n[/untrusted ${fakeNonce(1)}]`,
          after: '27 chars ("<p>A <b>short</b> tale.</p>")',
        },
      ],
      comments_removed: ["class=", "<img>"],
      lost_markup: ["h2", "i"],
      confirmed_by_reread: false,
    });
    expect(textOf(result)).toBe(
      [
        "Updated Book 7 in Library test-library: A Christmas Carol. Changed: comments.",
        `- comments: 58 chars → 27 chars ("<p>A <b>short</b> tale.</p>")`,
        "The sanitiser removed from comments: class=, <img>.",
        "The new Comments lack markup the old ones held: h2, i.",
        UNTRUSTED_FENCE_LEGEND,
        "Comments before this write:",
        `[untrusted ${fakeNonce(1)}]`,
        RICH,
        `[/untrusted ${fakeNonce(1)}]`,
      ].join("\n"),
    );
    expect(parityGaps(result.structuredContent ?? {}, textOf(result))).toEqual([]);
  });

  it("leaves comments_removed out when the sanitiser removed nothing", async () => {
    const client = await connect(shelf());
    const result = await client.callTool({
      name: "calibre_update_book",
      arguments: { book_id: 7, library_id: "test-library", comments: "A short tale." },
    });
    expect(result.structuredContent).not.toHaveProperty("comments_removed");
  });

  it("refuses comments that hold calibre_get_book's cut mark, saying why", async () => {
    const client = await connect(shelf());
    const result = await client.callTool({
      name: "calibre_update_book",
      arguments: {
        book_id: 7,
        library_id: "test-library",
        comments:
          "<p>Long text</p>… [cut at 6,000 of 9,412 chars; calibre_get_book with full_comments=true gives the whole text, up to 30,000 chars]",
      },
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(/^\[invalid_input\] comments holds the mark calibre_get_book puts where it cut/);
  });

  it("refuses comments the sanitiser reduces to nothing, naming what it removed", async () => {
    const server = shelf();
    const client = await connect(server);
    const result = await client.callTool({
      name: "calibre_update_book",
      arguments: { book_id: 7, library_id: "test-library", comments: '<img src="x.jpg" onerror="alert(1)">' },
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(/^\[invalid_input\] comments has no text once sanitised: it removed <img>\./);
    expect(server.writes).toEqual([]);
  });
});

describe("calibre_update_books with comments", () => {
  it("refuses it, steering to calibre_update_book", async () => {
    const server = shelf();
    const client = await connect(server);
    const result = await client.callTool({
      name: "calibre_update_books",
      arguments: { book_ids: [7], library_id: "test-library", comments: "<p>A short tale.</p>" },
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe(
      "[invalid_input] These Fields belong to one Book, so one call does not set them on many: comments. Set them Book by Book with calibre_update_book instead.",
    );
    expect(server.writes).toEqual([]);
  });
});

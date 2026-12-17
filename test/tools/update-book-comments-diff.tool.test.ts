// Tool seam (#672, ADR-0049): calibre_update_book through the in-memory MCP client. The Comments a
// write replaced come back fenced in the text and in structuredContent, `after` as length and first
// 120 chars, and the markup the write lost as lost_markup.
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
const OLD = '<p>Five staves.</p><table><tr><td>1843</td></tr></table><img src="cover.jpg">';
const open1 = `[untrusted ${fakeNonce(1)}]`;
const close1 = `[/untrusted ${fakeNonce(1)}]`;

async function update(args: { comments?: string; tags?: string[] }) {
  const book = aBook({ id: 7, title: "A Christmas Carol", authors: ["Charles Dickens"], tags: ["old"] });
  const server = new FakeContentServer({
    info: { libraries: [testLibrary], defaultLibraryId: testLibrary.id },
    books: { [testLibrary.id]: [{ ...book, comments: OLD }] },
  });
  const connected = await connectStdio({ pin: "2026-07-28" }, [], {
    server,
    settings: { ...fakeSettings, writeEnabled: true },
    providerOverrides: [{ token: NONCE_SOURCE, value: new FakeNonceSource() }],
  });
  open.push(connected);
  const result = await connected.client.callTool({
    name: "calibre_update_book",
    arguments: { book_id: 7, library_id: "test-library", ...args },
  });
  const text = result.content.map((c) => (c.type === "text" ? c.text : "")).join("\n");
  return { result, text };
}

describe("calibre_update_book replacing Comments", () => {
  it("fences before in both channels, shows after as length and start, and names the lost markup", async () => {
    const { result, text } = await update({ comments: `<p>${"b".repeat(300)}</p>` });
    const after = `307 chars ("<p>${"b".repeat(117)}…")`;
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toEqual({
      library_id: "test-library",
      book_id: 7,
      title: "A Christmas Carol",
      changed: [{ field: "comments", before: `${open1}\n${OLD}\n${close1}`, after }],
      lost_markup: ["table", "tr", "td", "img"],
      confirmed_by_reread: false,
    });
    expect(text).toBe(
      [
        "Updated Book 7 in Library test-library: A Christmas Carol. Changed: comments.",
        `- comments: 77 chars → ${after}`,
        "The new Comments lack markup the old ones held: table, tr, td, img.",
        UNTRUSTED_FENCE_LEGEND,
        "Comments before this write:",
        open1,
        OLD,
        close1,
      ].join("\n"),
    );
    expect(parityGaps(result.structuredContent ?? {}, text)).toEqual([]);
  });

  it("gives after as null for a clear", async () => {
    const { result } = await update({ comments: "" });
    expect(result.structuredContent).toMatchObject({
      changed: [{ field: "comments", before: `${open1}\n${OLD}\n${close1}`, after: null }],
      lost_markup: ["p", "table", "tr", "td", "img"],
    });
  });

  it("leaves every other Field's diff unfenced and adds no lost_markup when the Comments are untouched", async () => {
    const { result, text } = await update({ tags: ["new"] });
    expect(result.structuredContent).toMatchObject({
      changed: [{ field: "tags", before: ["old"], after: ["new"] }],
    });
    expect(result.structuredContent).not.toHaveProperty("lost_markup");
    expect(text).not.toContain("untrusted");
  });
});

describe("calibre_update_book giving a Book its first Comments", () => {
  it("gives before as null and no fence", async () => {
    const server = new FakeContentServer({
      info: { libraries: [testLibrary], defaultLibraryId: testLibrary.id },
      books: { [testLibrary.id]: [aBook({ id: 7 })] },
    });
    const connected = await connectStdio({ pin: "2026-07-28" }, [], {
      server,
      settings: { ...fakeSettings, writeEnabled: true },
    });
    open.push(connected);
    const result = await connected.client.callTool({
      name: "calibre_update_book",
      arguments: { book_id: 7, library_id: "test-library", comments: "<p>A short tale.</p>" },
    });
    expect(result.structuredContent).toMatchObject({
      changed: [{ field: "comments", before: null, after: '20 chars ("<p>A short tale.</p>")' }],
    });
    expect(result.structuredContent).not.toHaveProperty("lost_markup");
  });
});

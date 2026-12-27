// Tool seam (#475): calibre_book_card gives the Book card the Book's Comments as plain text, a line per
// paragraph and never fenced, since only the card reads them; cut at the length calibre_get_book cuts at.
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { parityGaps } from "../catalog/channel-parity.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { connectStdio, type Connected } from "../helpers.js";

const open: Connected[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
});

const myBooks = aLibrary({ id: "My_Books", name: "My Books" });
const cardWire = z.object({ book: z.object({ comments: z.string().nullable() }) });
const blocks = z.array(z.object({ type: z.string(), text: z.string().optional() }));

/** The Book card's answer for a Book with these stored Comments: its description and its whole text. */
async function cardOf(stored: { comments?: string }) {
  const server = new FakeContentServer({
    info: { libraries: [myBooks], defaultLibraryId: myBooks.id },
    books: { [myBooks.id]: [aBook({ id: 42, title: "Fluent Python", ...stored })] },
  });
  const connected = await connectStdio({ pin: "2026-07-28" }, [], { server });
  open.push(connected);
  const found = await connected.client.callTool({ name: "calibre_get_book", arguments: { book_id: 42 } });
  const { widget_handle: handle } = z.object({ widget_handle: z.string() }).parse(found.structuredContent);
  const card = await connected.client.callTool({ name: "calibre_book_card", arguments: { handle } });
  const text = blocks
    .parse(card.content)
    .map((block) => block.text ?? "")
    .join("\n");
  expect(parityGaps(card.structuredContent, text)).toEqual([]);
  return { comments: cardWire.parse(card.structuredContent).book.comments, text };
}

describe("calibre_book_card's description (#475)", () => {
  it("is the Comments as plain text, a line per paragraph and list item, without a fence", async () => {
    const { comments, text } = await cardOf({
      comments:
        '<div><p>A <b>practical</b>\n guide &amp; <a href="https://example.com/x">more</a>.</p>' +
        "<ul><li>Types</li><li><p>Tests</p></li></ul><script>alert(1)</script>" +
        "<table><tr><td>one</td><td>two</td></tr></table></div>",
    });
    expect(comments).toBe("A practical guide & more.\n- Types\n- Tests\none two");
    expect(text).toContain(`\nComments (the Book's description):\n${comments}`);
    expect(text).not.toContain("untrusted");
  });

  it("keeps markup the human wrote as text", async () => {
    const { comments } = await cardOf({ comments: "<p>Use &lt;b&gt; for bold</p>" });
    expect(comments).toBe("Use <b> for bold");
  });

  it("keeps the lines of Comments stored as plain text, which have no paragraph tags", async () => {
    const { comments } = await cardOf({ comments: "About Python.\n\nFor x < y  readers." });
    expect(comments).toBe("About Python.\nFor x < y readers.");
  });

  it("leaves out an HTML comment without a gap in the word around it", async () => {
    const { comments } = await cardOf({ comments: "<p>Py<!-- soft -->thon</p>" });
    expect(comments).toBe("Python");
  });

  it.each([
    ["without Comments", {}],
    ["whose Comments hold no text", { comments: '<p><img src="x.jpg"/></p>' }],
  ])("is null, and the text says nothing of it, for a Book %s", async (_name, stored) => {
    const { comments, text } = await cardOf(stored);
    expect(comments).toBeNull();
    expect(text).not.toContain("Comments");
  });

  it("is whole at 6,000 chars of text, however long its HTML", async () => {
    const { comments } = await cardOf({ comments: `<p>${"a".repeat(6000)}</p>` });
    expect(comments).toBe("a".repeat(6000));
  });

  it("is cut past 6,000 chars, with a mark that says where the rest is", async () => {
    const { comments } = await cardOf({ comments: `<p>${"a".repeat(6001)}</p>` });
    expect(comments).toBe(`${"a".repeat(6000)}… [cut at 6,000 of 6,001 chars; the whole text is in Calibre]`);
  });
});

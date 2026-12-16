// Tool seam (#472, #671): calibre_get_book shows the Book's Comments, its description, as stored HTML inside
// the Untrusted fence in both channels, last in the text under its label; a custom column of
// datatype comments goes by the same rule and stays in custom_fields. Book 12 is read by the real
// adapter from the Test library's recordings; the other cases run over a FakeContentServer.
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { createContentServer } from "../../src/adapters/content-server/content-server.js";
import { UNTRUSTED_FENCE_LEGEND } from "../../src/domain/book-text/untrusted-fence.js";
import type { Book } from "../../src/domain/book/book.js";
import { parityGaps } from "../catalog/channel-parity.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { startReplayServer, type ReplayServer } from "../fakes/replay-server.js";
import { connectStdio, fakeSettings, type Connected } from "../helpers.js";

const open: Connected[] = [];
const replays: ReplayServer[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
  await Promise.all(replays.splice(0).map((r) => r.close()));
});

const textOf = (result: { content: unknown }): string =>
  z
    .array(z.object({ type: z.string(), text: z.string().optional() }))
    .parse(result.content)
    .map((c) => c.text ?? "")
    .join("\n");

const LABEL = "Comments (the Book's description):";
const MORE = "calibre_get_book with full_comments=true gives the whole text, up to 30,000 chars";

/** The result's fence nonce, as its text opens the first fence. */
function nonceOf(text: string): string {
  const nonce = /\[untrusted ([0-9a-f]{8,})\]/.exec(text)?.[1];
  if (nonce === undefined) throw new Error(`no fence in: ${text}`);
  return nonce;
}

const fenced = (nonce: string, text: string): string => `[untrusted ${nonce}]\n${text}\n[/untrusted ${nonce}]`;

/** calibre_get_book on Test library Book `id`, over the replay server. */
async function recordedBook(id: number) {
  const replay = await startReplayServer();
  replays.push(replay);
  const settings = { ...fakeSettings, serverUrl: replay.url };
  const connected = await connectStdio({ pin: "2026-07-28" }, [], {
    settings,
    serverWith: () => createContentServer(settings),
  });
  open.push(connected);
  const result = await connected.client.callTool({
    name: "calibre_get_book",
    arguments: { book_id: id, library_id: "test-library" },
  });
  return { result, text: textOf(result) };
}

const myBooks = aLibrary({ id: "My_Books", name: "My Books" });

/** calibre_get_book on `book`, the one Book of a FakeContentServer Library. */
async function fakeBook(book: Book, args: { full_comments?: boolean | string } = {}) {
  const server = new FakeContentServer({
    info: { libraries: [myBooks], defaultLibraryId: myBooks.id },
    books: { [myBooks.id]: [book] },
  });
  const connected = await connectStdio({ pin: "2026-07-28" }, [], { server });
  open.push(connected);
  const result = await connected.client.callTool({
    name: "calibre_get_book",
    arguments: { book_id: book.id, ...args },
  });
  return { result, text: textOf(result) };
}

const BOOK_12_COMMENTS =
  "Open-licensed textbook (CC BY-SA 4.0, Oscar Levin, 3rd edition). A long PDF with an outline, exercises and " +
  "figures, to test text extraction and the chapter map. Copied from a personal library with the license checked " +
  "by the owner; metadata written fresh for this Test library.";

describe("calibre_get_book shows the Book's Comments (#472)", () => {
  it("ends Book 12's text with its long-text column and its Comments, each fenced, after the links", async () => {
    const { result, text } = await recordedBook(12);
    const nonce = nonceOf(text);
    const lines = text.split("\n");
    expect(lines.indexOf(LABEL)).toBeGreaterThan(lines.findIndex((line) => line.startsWith("Open in Calibre: ")));
    expect(text).toContain(
      [
        UNTRUSTED_FENCE_LEGEND,
        "Review (#review):",
        fenced(nonce, "Dense but clear; do the exercises."),
        LABEL,
        fenced(nonce, BOOK_12_COMMENTS),
      ].join("\n"),
    );
    expect(text.endsWith(fenced(nonce, BOOK_12_COMMENTS))).toBe(true);
    expect(parityGaps(result.structuredContent, text)).toEqual([]);
  });

  it("gives Book 12's Comments and its long-text column in structuredContent, in the text's fence", async () => {
    const { result, text } = await recordedBook(12);
    const nonce = nonceOf(text);
    expect(result.structuredContent).toMatchObject({
      book: {
        comments: fenced(nonce, BOOK_12_COMMENTS),
        custom_fields: expect.arrayContaining([
          { key: "#review", name: "Review", value: fenced(nonce, "Dense but clear; do the exercises.") },
        ]),
      },
    });
  });

  it("keeps the title and the other short Fields outside the fence", async () => {
    const { text } = await recordedBook(12);
    const lines = text.split("\n");
    expect(lines[0]).toBe("Book 12 in Library test-library: Discrete Mathematics: An Open Introduction");
    expect(lines).toContain("Status (#status): to read");
  });

  it("shows a dash and gives null for a Book without Comments, with no fence", async () => {
    const { result, text } = await fakeBook(aBook({ id: 42, title: "Fluent Python" }));
    expect(text.split("\n").at(-1)).toBe(`${LABEL} —`);
    expect(text).not.toContain("[untrusted");
    expect(result.structuredContent).toMatchObject({ book: { comments: null } });
  });

  it("gives the Comments as stored HTML, never as Markdown", async () => {
    const comments = '<p>A <b>practical</b> guide.</p><ul><li>Types</li></ul><script>alert("x")</script>';
    const { result, text } = await fakeBook(aBook({ comments }));
    const nonce = nonceOf(text);
    expect(text.endsWith([LABEL, fenced(nonce, comments)].join("\n"))).toBe(true);
    expect(result.structuredContent).toMatchObject({ book: { comments: fenced(nonce, comments) } });
    expect(parityGaps(result.structuredContent, text)).toEqual([]);
  });

  it("cuts Comments over 6,000 chars, the mark naming full_comments=true inside the fence in both channels", async () => {
    const book = aBook({ comments: `<p>${"x".repeat(7000)}</p>` });
    const { result, text } = await fakeBook(book);
    const nonce = nonceOf(text);
    const cut = fenced(nonce, `<p>${"x".repeat(5997)}… [cut at 6,000 of 7,007 chars; ${MORE}]`);
    expect(text.endsWith(cut)).toBe(true);
    expect(result.structuredContent).toMatchObject({ book: { comments: cut } });
  });

  it("shows a long-text column by its interpret_as, fenced in custom_fields, and an empty one as a dash", async () => {
    const book = aBook({
      customFields: [
        {
          key: "#review",
          name: "Review",
          datatype: "comments",
          value: "<p>Read <b>twice</b></p>",
          interpretAs: "html",
        },
        { key: "#notes", name: "Notes", datatype: "comments", value: "**Dense** <b>", interpretAs: "markdown" },
        { key: "#blurb", name: "Blurb", datatype: "comments", value: null, interpretAs: "html" },
        { key: "#shelf", name: "Shelf", datatype: "text", value: "Quarantine" },
      ],
    });
    const { result, text } = await fakeBook(book);
    const nonce = nonceOf(text);
    expect(text).toContain(
      [
        "Review (#review):",
        fenced(nonce, "<p>Read <b>twice</b></p>"),
        "Notes (#notes):",
        fenced(nonce, "**Dense** <b>"),
      ].join("\n"),
    );
    expect(text.split("\n")).toEqual(expect.arrayContaining(["Blurb (#blurb): —", "Shelf (#shelf): Quarantine"]));
    expect(result.structuredContent).toMatchObject({
      book: {
        custom_fields: expect.arrayContaining([
          { key: "#review", name: "Review", value: fenced(nonce, "<p>Read <b>twice</b></p>") },
          { key: "#notes", name: "Notes", value: fenced(nonce, "**Dense** <b>") },
          { key: "#blurb", name: "Blurb", value: null },
          { key: "#shelf", name: "Shelf", value: "Quarantine" },
        ]),
      },
    });
    expect(parityGaps(result.structuredContent, text)).toEqual([]);
  });

  it("cuts a long-text column over 6,000 chars too", async () => {
    const book = aBook({
      customFields: [
        { key: "#notes", name: "Notes", datatype: "comments", value: "y".repeat(6500), interpretAs: "long-text" },
      ],
    });
    const { text } = await fakeBook(book);
    expect(text).toContain(`${"y".repeat(6000)}… [cut at 6,000 of 6,500 chars; ${MORE}]`);
  });

  it.each([true, "true"])("gives the Comments and a comments column whole with full_comments %j", async (full) => {
    const comments = `<p>${"x".repeat(7000)}</p>`;
    const notes = "y".repeat(6500);
    const book = aBook({
      comments,
      customFields: [{ key: "#notes", name: "Notes", datatype: "comments", value: notes, interpretAs: "long-text" }],
    });
    const { result, text } = await fakeBook(book, { full_comments: full });
    const nonce = nonceOf(text);
    expect(text.endsWith([LABEL, fenced(nonce, comments)].join("\n"))).toBe(true);
    expect(text).not.toContain("[cut at");
    expect(result.structuredContent).toMatchObject({
      book: {
        comments: fenced(nonce, comments),
        custom_fields: [{ key: "#notes", name: "Notes", value: fenced(nonce, notes) }],
      },
    });
  });

  it("cuts even a full_comments answer past 30,000 chars, naming the ceiling", async () => {
    const book = aBook({ comments: "x".repeat(31_000) });
    const { result, text } = await fakeBook(book, { full_comments: true });
    const nonce = nonceOf(text);
    const cut = fenced(
      nonce,
      `${"x".repeat(30_000)}… [cut at 30,000 of 31,000 chars, the most calibre_get_book shows; the rest is only in Calibre]`,
    );
    expect(text.endsWith(cut)).toBe(true);
    expect(result.structuredContent).toMatchObject({ book: { comments: cut } });
  });
});

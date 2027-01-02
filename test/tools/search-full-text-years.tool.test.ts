// Tool seam (#976): calibre_search_full_text shows each Book's publication year in both channels,
// and a failed read of the years goes to the Server log, not to the model.
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { NONCE_SOURCE } from "../../src/app/ports/runtime.js";
import { parityGaps } from "../catalog/channel-parity.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { FakeNonceSource } from "../fakes/fake-nonce-source.js";
import { connectStdio, type Connected } from "../helpers.js";

const open: Connected[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
});

const myBooks = aLibrary({ id: "My_Books", name: "My Books" });
const books = [
  aBook({ id: 8, title: "Pride and Prejudice", authors: ["Jane Austen"], published: "1813-01-28T00:00:00+00:00" }),
  aBook({ id: 9, title: "Tide Tables", authors: ["Iris Moor"] }),
];

const shelf = (): FakeContentServer =>
  new FakeContentServer({
    info: { libraries: [myBooks], defaultLibraryId: myBooks.id },
    ftsLibraryIds: [myBooks.id],
    books: { [myBooks.id]: books },
    fullText: { [myBooks.id]: { darcy: { bookIds: [8, 9], snippets: { 8: ["a"], 9: ["b"] } } } },
  });

const output = z.object({ books: z.array(z.object({ book_id: z.number(), published: z.number().nullable() })) });

async function searched(server: FakeContentServer) {
  const lines: string[] = [];
  const connected = await connectStdio({ pin: "2026-07-28" }, [], {
    server,
    providerOverrides: [{ token: NONCE_SOURCE, value: new FakeNonceSource() }],
    logWriter: (line) => lines.push(line),
  });
  open.push(connected);
  const result = await connected.client.callTool({ name: "calibre_search_full_text", arguments: { query: "darcy" } });
  const text = z
    .array(z.object({ text: z.string().optional() }))
    .parse(result.content)
    .map((c) => c.text ?? "")
    .join("\n");
  return { result, text, log: lines.join("\n") };
}

describe("calibre_search_full_text publication year (#976)", () => {
  it("puts the year beside the title and authors in both channels, null when there is none", async () => {
    const { result, text } = await searched(shelf());
    expect(output.parse(result.structuredContent).books).toEqual([
      { book_id: 8, published: 1813 },
      { book_id: 9, published: null },
    ]);
    expect(text).toContain("- Book 8: Pride and Prejudice — Jane Austen (1813)\n");
    expect(text).toContain("- Book 9: Tide Tables — Iris Moor\n");
    expect(parityGaps(result.structuredContent, text)).toEqual([]);
  });

  it("keeps the hits without years and logs the failure when the read fails", async () => {
    const server = shelf();
    server.failSummariesWith({ code: "bad_response", retryable: false, url: "http://x", status: 500 });
    const { result, text, log } = await searched(server);
    expect(result.isError).toBeFalsy();
    expect(output.parse(result.structuredContent).books.map((b) => b.published)).toEqual([null, null]);
    expect(text).toContain("- Book 8: Pride and Prejudice — Jane Austen\n");
    expect(text).not.toContain("bad_response");
    expect(log).toContain('"yearsFailure":"bad_response"');
  });
});

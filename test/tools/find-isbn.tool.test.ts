// Tool seam: calibre_find_isbn through the MCP client (#460, ADR-0041): wire names, annotations,
// Toolset `curation`, the snippets inside the Untrusted fence, and text and structuredContent parity.
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { TEXT_EXTRACTOR } from "../../src/app/ports/converters.js";
import { NONCE_SOURCE } from "../../src/app/ports/runtime.js";
import { UNTRUSTED_FENCE_LEGEND } from "../../src/domain/book-text/untrusted-fence.js";
import { toolParityGaps } from "../catalog/channel-parity.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer, formatFileKey } from "../fakes/fake-content-server.js";
import { FakeNonceSource, fakeNonce } from "../fakes/fake-nonce-source.js";
import { FakeTextExtractor } from "../fakes/fake-text-extractor.js";
import { connectStdio, fakeSettings, type Connected } from "../helpers.js";
import type { Settings } from "../../src/app/ports/runtime.js";

const open: Connected[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
});

const myBooks = aLibrary({ id: "My_Books", name: "My Books" });
const ISBN_A = "9780306406157";
const ISBN_B = "9780132350884";

/** A client over a Library whose Book 7 holds `text` as an EPUB. */
async function connect(text: string, settings: Partial<Settings> = {}): Promise<Connected["client"]> {
  const server = new FakeContentServer({
    info: { libraries: [myBooks], defaultLibraryId: myBooks.id },
    books: { [myBooks.id]: [aBook({ id: 7, title: "Dune", formats: ["EPUB"] })] },
    files: { [formatFileKey(myBooks.id, 7, "epub")]: new TextEncoder().encode(text) },
  });
  const connected = await connectStdio({ pin: "2026-07-28" }, [], {
    server,
    settings: { ...fakeSettings, ...settings },
    providerOverrides: [
      { token: NONCE_SOURCE, value: new FakeNonceSource() },
      { token: TEXT_EXTRACTOR, value: new FakeTextExtractor() },
    ],
  });
  open.push(connected);
  return connected.client;
}

const textOf = (result: { content: unknown }): string =>
  z
    .array(z.object({ type: z.string(), text: z.string().optional() }))
    .parse(result.content)
    .map((c) => c.text ?? "")
    .join("\n");

const findShape = z.object({
  library_id: z.string(),
  book_id: z.number(),
  title: z.string(),
  format: z.string().nullable(),
  stored_isbn: z.string().nullable(),
  outcome: z.string(),
  candidates: z.array(z.object({ isbn: z.string(), labeled: z.boolean(), snippet: z.string() })),
  proposal: z.object({ changes: z.object({ identifiers: z.object({ isbn: z.string() }) }) }).nullable(),
  writes_off_note: z.string().nullable(),
});

describe("calibre_find_isbn in tools/list", () => {
  it("is listed read-only and closed-world under Toolset curation, taking book_id and library_id", async () => {
    const client = await connect("");
    const tool = (await client.listTools()).tools.find((t) => t.name === "calibre_find_isbn");
    expect(tool?.annotations).toMatchObject({
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    });
    expect(Object.keys(tool?.inputSchema.properties ?? {}).toSorted()).toEqual(["book_id", "library_id"]);
    const names = async (toolsets: Settings["toolsets"]) =>
      (await (await connect("", { toolsets })).listTools()).tools.map((t) => t.name);
    expect(await names(["core", "curation"])).toContain("calibre_find_isbn");
    expect(await names(["core", "reading"])).not.toContain("calibre_find_isbn");
  });
});

describe("calibre_find_isbn", () => {
  it("gives the candidate with its snippet inside the Untrusted fence, and the proposal, in both channels", async () => {
    const client = await connect(`Dune\nFirst edition. ISBN ${ISBN_A}\nPrinted in Ukraine`, { writeEnabled: true });
    const result = await client.callTool({ name: "calibre_find_isbn", arguments: { book_id: 7 } });
    expect(result.isError).toBeFalsy();
    const found = findShape.parse(result.structuredContent);
    const snippet = `Dune First edition. ISBN ${ISBN_A} Printed in Ukraine`;
    expect(found).toMatchObject({
      library_id: "My_Books",
      book_id: 7,
      format: "epub",
      outcome: "proposal",
      proposal: { changes: { identifiers: { isbn: ISBN_A } } },
      candidates: [
        {
          isbn: ISBN_A,
          labeled: true,
          snippet: `[untrusted ${fakeNonce(1)}]\n${snippet}\n[/untrusted ${fakeNonce(1)}]`,
        },
      ],
      writes_off_note: null,
    });
    const text = textOf(result);
    expect(text).toContain(UNTRUSTED_FENCE_LEGEND);
    expect(text).toContain(`[untrusted ${fakeNonce(1)}]\n${snippet}\n[/untrusted ${fakeNonce(1)}]`);
    expect(text).toContain(`Apply: calibre_update_book with book_id 7, identifiers {"isbn":"${ISBN_A}"}.`);
    expect(toolParityGaps("calibre_find_isbn", result.structuredContent, text)).toEqual([]);
  });

  it("keeps the proposal with the Write gate off, and says writes are off", async () => {
    const client = await connect(`ISBN ${ISBN_A}`, { writeEnabled: false });
    const result = await client.callTool({ name: "calibre_find_isbn", arguments: { book_id: 7 } });
    const found = findShape.parse(result.structuredContent);
    expect(found.proposal).not.toBeNull();
    expect(found.writes_off_note).toContain("CALIBRE_MCP_ENABLE_WRITE");
    expect(textOf(result)).toContain(found.writes_off_note ?? "");
  });

  it("lists the candidates and says to pick by the snippet when two ISBNs differ", async () => {
    const client = await connect(`ISBN ${ISBN_A}\n\nOther edition: ISBN ${ISBN_B}`);
    const result = await client.callTool({ name: "calibre_find_isbn", arguments: { book_id: 7 } });
    const found = findShape.parse(result.structuredContent);
    expect(found).toMatchObject({ outcome: "ambiguous", proposal: null });
    expect(found.candidates.map((c) => c.isbn)).toEqual([ISBN_A, ISBN_B]);
    expect(textOf(result)).toContain("pick the right one by its snippet");
    expect(toolParityGaps("calibre_find_isbn", result.structuredContent, textOf(result))).toEqual([]);
  });

  it("says why there are no candidates", async () => {
    const client = await connect("Dune, by Frank Herbert.");
    const result = await client.callTool({ name: "calibre_find_isbn", arguments: { book_id: 7 } });
    expect(findShape.parse(result.structuredContent)).toMatchObject({ outcome: "no_isbn_in_text", candidates: [] });
    expect(textOf(result)).toContain("No ISBN is printed in the text");
  });

  it("refuses a book_id no Book has", async () => {
    const client = await connect("");
    const result = await client.callTool({ name: "calibre_find_isbn", arguments: { book_id: 99 } });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain("[book_not_found]");
  });
});

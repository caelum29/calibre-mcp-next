// Tool seam: calibre_find_duplicates through the MCP client (#490), over the recorded Test library
// and its Duplicate pairs (docs/test-library.md): its wire names, annotations,
// the verdicts the doc gives the pairs, text and structuredContent parity, and the Write-gate-off line.
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { createContentServer } from "../../src/adapters/content-server/content-server.js";
import type { Settings } from "../../src/app/ports/runtime.js";
import { sentExpressionLine } from "../../src/domain/book/sent-expression.js";
import { toolParityGaps } from "../catalog/channel-parity.js";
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

/** A client of this server over a Content Server that replays the Test library's recordings. */
async function connectReplay(settings: Partial<Settings> = {}): Promise<Connected["client"]> {
  const replay = await startReplayServer();
  replays.push(replay);
  const server = createContentServer({ ...fakeSettings, serverUrl: replay.url, maxRetries: 2 });
  const connected = await connectStdio({ pin: "2026-07-28" }, [], {
    server,
    settings: { ...fakeSettings, ...settings },
  });
  open.push(connected);
  return connected.client;
}

/** The tool names a server with these settings lists. */
const listedNames = async (settings: Partial<Settings>): Promise<string[]> =>
  (await (await connectReplay(settings)).listTools()).tools.map((t) => t.name);

function textOf(result: { content: { type: string; text?: string }[] }): string {
  return result.content.map((c) => (c.type === "text" ? (c.text ?? "") : "")).join("\n");
}

const runShape = z.object({
  library_id: z.string(),
  library_books: z.number(),
  compared: z.number(),
  capped: z.boolean(),
  total: z.number(),
  groups: z.array(
    z.object({
      verdict: z.string(),
      books: z.array(z.object({ book_id: z.number(), selected: z.boolean() })),
      shared: z.array(z.object({ fact: z.string(), book_ids: z.array(z.number()) })),
      differ: z.array(z.object({ fact: z.string(), book_ids: z.array(z.number()) })),
      target_id: z.number(),
      target_rule: z.string(),
      source_ids: z.array(z.number()),
    }),
  ),
  next_cursor: z.string().nullable(),
  writes_off_note: z.string().nullable(),
});

type GroupWire = z.infer<typeof runShape>["groups"][number];

/** A group as its Book ids, verdict and Target Book. */
const shapeOf = (group: GroupWire) => ({
  ids: group.books.map((b) => b.book_id),
  verdict: group.verdict,
  target: group.target_id,
  rule: group.target_rule,
  sources: group.source_ids,
});

describe("calibre_find_duplicates in tools/list", () => {
  it("is listed read-only and closed-world, with every hint explicit and the Spec's wire names", async () => {
    const client = await connectReplay();
    const tool = (await client.listTools()).tools.find((t) => t.name === "calibre_find_duplicates");
    expect(tool?.annotations).toMatchObject({
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    });
    expect(Object.keys(tool?.inputSchema.properties ?? {}).toSorted()).toEqual([
      "book_ids",
      "cursor",
      "library_id",
      "limit",
      "query",
    ]);
  });

  it("is listed whatever the Write gate says", async () => {
    expect(await listedNames({ writeEnabled: false })).toContain("calibre_find_duplicates");
    expect(await listedNames({ writeEnabled: true })).toContain("calibre_find_duplicates");
  });
});

describe("calibre_find_duplicates with an empty book_ids (#866)", () => {
  it("is refused as invalid_input, and says how to ask for the whole Library", async () => {
    const client = await connectReplay();
    const result = await client.callTool({ name: "calibre_find_duplicates", arguments: { book_ids: [] } });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe(
      "[invalid_input] The book_ids list names no Book. To run over the whole Library, leave out both book_ids and query.",
    );
  });
});

describe("calibre_find_duplicates over the recorded Test library", () => {
  it("finds the four Duplicate pairs with the verdicts docs/test-library.md gives them, in both channels", async () => {
    const client = await connectReplay();
    const result = await client.callTool({ name: "calibre_find_duplicates", arguments: {} });
    expect(result.isError).toBeFalsy();
    const run = runShape.parse(result.structuredContent);
    expect(run).toMatchObject({ library_id: "test-library", library_books: 18, compared: 18, capped: false, total: 4 });
    expect(run.groups.map(shapeOf)).toEqual([
      { ids: [8, 16], verdict: "same", target: 8, rule: "formats", sources: [16] },
      { ids: [12, 21], verdict: "same", target: 12, rule: "isbn", sources: [21] },
      { ids: [14, 17], verdict: "edition?", target: 14, rule: "isbn", sources: [17] },
      { ids: [19, 20], verdict: "same", target: 19, rule: "lowest_id", sources: [20] },
    ]);
    const translation = run.groups[3]?.differ.map((fact) => fact.fact);
    expect(translation).toContain("languages_differ");
    expect(toolParityGaps("calibre_find_duplicates", result.structuredContent, textOf(result))).toEqual([]);
  });

  it("finds Book 16's copy for book_ids [16], and marks Book 8 outside the selection in both channels", async () => {
    const client = await connectReplay();
    const result = await client.callTool({ name: "calibre_find_duplicates", arguments: { book_ids: [16] } });
    const run = runShape.parse(result.structuredContent);
    expect(run.groups.map((group) => group.books.map((b) => [b.book_id, b.selected]))).toEqual([
      [
        [8, false],
        [16, true],
      ],
    ]);
    expect(textOf(result)).toMatch(/Book 8: .*outside the selection/);
    expect(toolParityGaps("calibre_find_duplicates", result.structuredContent, textOf(result))).toEqual([]);
  });

  it("pages the groups with a Cursor named in the text", async () => {
    const client = await connectReplay();
    const first = await client.callTool({ name: "calibre_find_duplicates", arguments: { limit: 3 } });
    const cursor = runShape.parse(first.structuredContent).next_cursor ?? "";
    expect(textOf(first)).toContain(cursor);
    const second = await client.callTool({ name: "calibre_find_duplicates", arguments: { limit: 3, cursor } });
    const run = runShape.parse(second.structuredContent);
    expect(run.groups.map((group) => group.books.map((b) => b.book_id))).toEqual([[19, 20]]);
    expect(run.next_cursor).toBeNull();
  });

  it("keeps the groups with the Write gate off, and says how to merge them in Calibre", async () => {
    const off = await (
      await connectReplay({ writeEnabled: false })
    ).callTool({
      name: "calibre_find_duplicates",
      arguments: { book_ids: [16] },
    });
    const note = runShape.parse(off.structuredContent).writes_off_note;
    expect(note).toContain("Merge book records");
    expect(textOf(off)).toContain(note ?? "");
    expect(runShape.parse(off.structuredContent).groups).toHaveLength(1);

    const on = await (
      await connectReplay({ writeEnabled: true })
    ).callTool({
      name: "calibre_find_duplicates",
      arguments: { book_ids: [16] },
    });
    expect(runShape.parse(on.structuredContent).writes_off_note).toBeNull();
  });

  it("refuses a call naming Books both by query and by book_ids, with invalid_input", async () => {
    const client = await connectReplay();
    const result = await client.callTool({
      name: "calibre_find_duplicates",
      arguments: { query: "tags:x", book_ids: [16] },
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain("invalid_input");
  });
});

describe("calibre_find_duplicates: the Search hints of its query (#635)", () => {
  const QUERY = String.raw`genre:x or tags:"~^a \(b\)$"`;
  const SENT = String.raw`genre:x or tags:"~^a \\(b\\)$"`;

  async function connectShelf(): Promise<Connected["client"]> {
    const library = aLibrary({ id: "My_Books", name: "My Books" });
    const server = new FakeContentServer({
      info: { libraries: [library], defaultLibraryId: library.id },
      books: { [library.id]: [aBook({ id: 1 })] },
      matches: { [library.id]: { [SENT]: [1] } },
    });
    const connected = await connectStdio({ pin: "2026-07-28" }, [], { server });
    open.push(connected);
    return connected.client;
  }

  it("gives the hint lines of calibre_find_books, after the sent-expression line, in both channels", async () => {
    const client = await connectShelf();
    const found = await client.callTool({ name: "calibre_find_books", arguments: { query: QUERY } });
    const { hints } = z.object({ hints: z.array(z.string()).length(1) }).parse(found.structuredContent);
    const result = await client.callTool({ name: "calibre_find_duplicates", arguments: { query: QUERY } });
    expect(result.structuredContent).toMatchObject({ sent_query: SENT, hints });
    expect(textOf(result).split("\n").slice(1, 3)).toEqual([sentExpressionLine(QUERY, SENT), ...hints]);
  });

  it("leaves hints out of structuredContent when there are none", async () => {
    const client = await connectShelf();
    const result = await client.callTool({ name: "calibre_find_duplicates", arguments: { book_ids: [1] } });
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).not.toHaveProperty("hints");
  });
});

// #491: the two PDFs of one book (docs/test-library.md, "Duplicate pairs") and Book 12's Annotations.
describe("calibre_find_duplicates: Format sizes and Annotation counts", () => {
  const detailShape = z.object({
    groups: z.array(
      z.object({
        books: z.array(z.object({ book_id: z.number(), annotation_count: z.number() })),
        differ: z.array(z.object({ fact: z.string(), sizes: z.array(z.number()).optional() })),
        target_id: z.number(),
        target_rule: z.string(),
      }),
    ),
  });

  it("gives the two PDFs' sizes and Book 12's Annotation count in both channels", async () => {
    const client = await connectReplay();
    const result = await client.callTool({ name: "calibre_find_duplicates", arguments: { book_ids: [12] } });
    const [group] = detailShape.parse(result.structuredContent).groups;
    expect(group?.books).toEqual([
      { book_id: 12, annotation_count: 2 },
      { book_id: 21, annotation_count: 0 },
    ]);
    expect(group?.differ).toContainEqual({ fact: "both_have_format", sizes: [2_899_776, 2_401_424] });
    const text = textOf(result);
    expect(text).toContain("both_have_format PDF (Book 12: 2899776 bytes, Book 21: 2401424 bytes)");
    expect(text).toMatch(/- Book 12: .*2 Annotations/);
    expect(text).toMatch(/- Book 21: .*0 Annotations/);
  });

  it("says in both channels why there are no counts for a login that may not read Annotations", async () => {
    const library = aLibrary({ id: "lib", name: "lib" });
    const server = new FakeContentServer({
      info: { libraries: [library], defaultLibraryId: library.id },
      books: { lib: [1, 2].map((id) => aBook({ id, title: "Emma", authors: ["Jane Austen"] })) },
    });
    server.failAnnotationsWith({ code: "write_access_denied", retryable: false, url: "http://x", reason: "no" });
    const connected = await connectStdio({ pin: "2026-07-28" }, [], { server, settings: fakeSettings });
    open.push(connected);
    const result = await connected.client.callTool({ name: "calibre_find_duplicates", arguments: {} });
    const note = "Annotation counts are unknown, so no Target Book was chosen by them";
    expect(textOf(result)).toContain(note);
    const wire = z
      .object({
        annotations_note: z.string(),
        groups: z.array(z.object({ books: z.array(z.record(z.string(), z.unknown())) })),
      })
      .parse(result.structuredContent);
    expect(wire.annotations_note).toContain(note);
    expect(wire.groups[0]?.books[0]).not.toHaveProperty("annotation_count");
  });
});

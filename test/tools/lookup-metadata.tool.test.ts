// Tool seam: calibre_lookup_metadata through the MCP client (#461, ADR-0041), over the lookups #457 recorded
// on Calibre 9.20 and over FakeContentServer: wire names, annotations, Toolset `curation`, text and
// structuredContent parity, and the words of a failed lookup.
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { createContentServer } from "../../src/adapters/content-server/content-server.js";
import type { ContentServer } from "../../src/app/ports/content-server.js";
import { TEXT_EXTRACTOR } from "../../src/app/ports/converters.js";
import type { Settings } from "../../src/app/ports/runtime.js";
import { toolParityGaps } from "../catalog/channel-parity.js";
import { aBook, aCalibreVersion, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { FakeTextExtractor } from "../fakes/fake-text-extractor.js";
import { ManualClock } from "../fakes/manual-clock.js";
import { startReplayServer, type ReplayOptions, type ReplayServer } from "../fakes/replay-server.js";
import { connectStdio, fakeSettings, type Connected } from "../helpers.js";

const open: Connected[] = [];
const replays: ReplayServer[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
  await Promise.all(replays.splice(0).map((r) => r.close()));
});

async function connect(server: ContentServer, settings: Partial<Settings> = {}) {
  const connected = await connectStdio({ pin: "2026-07-28" }, [], {
    server,
    settings: { ...fakeSettings, writeEnabled: true, ...settings },
    providerOverrides: [{ token: TEXT_EXTRACTOR, value: new FakeTextExtractor() }],
  });
  open.push(connected);
  return connected.client;
}

/** Calibre as the recordings hold it, `intercept` answering first. */
async function recorded(intercept?: ReplayOptions["intercept"]): Promise<ContentServer> {
  const replay = await startReplayServer(intercept ? { intercept } : {});
  replays.push(replay);
  return createContentServer({ ...fakeSettings, serverUrl: replay.url, maxRetries: 0 }, undefined, new ManualClock());
}

const RECORDED_BOOK_14 = "test/fixtures/content-server/ajax-book-14-test-library-33f6a9b7.json";

/** Book 14 (SICP) as recorded, but as an importer would leave it: a raw file name, no authors, publisher or date. */
const asImported: ReplayOptions["intercept"] = (target) => {
  if (target !== "/ajax/book/14/test-library") return undefined;
  const { json } = z
    .object({ json: z.record(z.string(), z.unknown()) })
    .parse(JSON.parse(readFileSync(RECORDED_BOOK_14, "utf8")));
  const book = { ...json, title: "795731065", authors: ["Unknown"], publisher: null, pubdate: "None" };
  return { body: JSON.stringify(book) };
};

const textOf = (result: { content: unknown }): string =>
  z
    .array(z.object({ type: z.string(), text: z.string().optional() }))
    .parse(result.content)
    .map((c) => c.text ?? "")
    .join("\n");

const lookUp = (client: Connected["client"], bookId = 14) =>
  client.callTool({ name: "calibre_lookup_metadata", arguments: { book_id: bookId } });

const SICP = "Structure and Interpretation of Computer Programs - 2nd Edition";
const SICP_AUTHORS = ["Harold Abelson", "Gerald Jay Sussman", "Julie Sussman"];

const listed = async (settings: Partial<Settings>) =>
  (await (await connect(new FakeContentServer(), settings)).listTools()).tools;

describe("calibre_lookup_metadata in tools/list", () => {
  it("is listed read-only and open-world under Toolset curation, taking book_id and library_id", async () => {
    const tool = (await listed({ writeEnabled: false })).find((t) => t.name === "calibre_lookup_metadata");
    expect(tool?.annotations).toEqual({
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    });
    expect(Object.keys(tool?.inputSchema.properties ?? {}).toSorted()).toEqual(["book_id", "library_id"]);
    const names = (await listed({ toolsets: ["core", "reading"] })).map((t) => t.name);
    expect(names).not.toContain("calibre_lookup_metadata");
  });
});

describe("calibre_lookup_metadata over the recorded lookups", () => {
  it("proposes what the Book lacks, with the key and the sources' ids, in both channels", async () => {
    const result = await lookUp(await connect(await recorded(asImported)));
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toEqual({
      library_id: "test-library",
      book_id: 14,
      title: "795731065",
      outcome: "proposal",
      key: "isbn:9780262510875",
      tried: ["isbn:9780262510875"],
      found: {
        title: SICP,
        authors: SICP_AUTHORS,
        source_ids: { google: "iL34DwAAQBAJ", amazon: "0262510871" },
      },
      proposal: { changes: { title: SICP, authors: SICP_AUTHORS, publisher: "MIT Press", pubdate: "1996-07-25" } },
      warnings: [],
      no_isbn_reason: null,
      writes_off_note: null,
    });
    const text = textOf(result);
    expect(text).toContain(`- title: "795731065" → "${SICP}"`);
    expect(text).toContain('- publisher: none → "MIT Press"');
    expect(text).toContain(
      `Apply: calibre_update_book with book_id 14, title "${SICP}", authors ${JSON.stringify(SICP_AUTHORS)}, publisher "MIT Press", pubdate "1996-07-25".`,
    );
    expect(toolParityGaps("calibre_lookup_metadata", result.structuredContent, text)).toEqual([]);
  });

  it("says there is nothing to propose for the Book as it is", async () => {
    const result = await lookUp(await connect(await recorded()));
    expect(result.structuredContent).toMatchObject({ outcome: "nothing_to_propose", title: SICP, proposal: null });
    expect(textOf(result)).toContain("Outcome: nothing_to_propose.");
  });

  it("reports a job that failed in Calibre as a lookup, not as a change", async () => {
    const failed = { running: false, ok: false, was_aborted: false, traceback: "Traceback\nValueError: no sources\n" };
    const server = await recorded((target) =>
      target.startsWith("/metadata-download/status/") ? { body: JSON.stringify(failed) } : undefined,
    );
    const result = await lookUp(await connect(server));
    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(
      /^\[server_error\] Calibre at \S+ could not look the metadata up: ValueError: no sources$/,
    );
  });
});

describe("calibre_lookup_metadata over FakeContentServer", () => {
  const myBooks = aLibrary({ id: "My_Books", name: "My Books" });
  const ISBN = "9780306406157";
  const shelf = (over: ConstructorParameters<typeof FakeContentServer>[0] = {}) =>
    new FakeContentServer({
      info: { libraries: [myBooks], defaultLibraryId: myBooks.id },
      books: { [myBooks.id]: [aBook({ id: 7, title: "Guards! Guards!", identifiers: { isbn: ISBN } })] },
      lookups: {
        [myBooks.id]: [
          {
            bookId: 7,
            query: { identifiers: { isbn: ISBN } },
            found: { candidates: [{ title: "Mort", series: { name: "Discworld", index: 4 } }], ignoredFields: [] },
          },
        ],
      },
      ...over,
    });

  it("names a series' number as calibre_update_book does, and shows a warning in both channels", async () => {
    const result = await lookUp(await connect(shelf()), 7);
    const { proposal, warnings } = z
      .object({ proposal: z.object({ changes: z.unknown() }), warnings: z.array(z.string()) })
      .parse(result.structuredContent);
    expect(proposal.changes).toEqual({ series: "Discworld", series_index: 4 });
    expect(warnings).toEqual([expect.stringContaining('the Book is "Guards! Guards!" but the lookup found "Mort"')]);
    expect(textOf(result)).toContain(`WARNING: ${warnings[0] ?? "?"}`);
    expect(textOf(result)).toContain('series "Discworld", series_index 4.');
  });

  it("proposes only the Fields it fills, an ISBN as an identifier", async () => {
    const isbnless = {
      books: { [myBooks.id]: [aBook({ id: 7, title: "Mort", authors: ["Terry Pratchett"], formats: [] })] },
      lookups: {
        [myBooks.id]: [
          {
            bookId: 7,
            query: { title: "Mort", authors: ["Terry Pratchett"] },
            found: { candidates: [{ title: "Mort", identifiers: { isbn: ISBN } }], ignoredFields: [] },
          },
        ],
      },
    };
    const result = await lookUp(await connect(shelf(isbnless)), 7);
    expect(result.structuredContent).toMatchObject({ proposal: { changes: { identifiers: { isbn: ISBN } } } });
    const { proposal } = z
      .object({ proposal: z.object({ changes: z.object({}).loose() }) })
      .parse(result.structuredContent);
    expect(Object.keys(proposal.changes)).toEqual(["identifiers"]);
    expect(textOf(result)).toContain(`identifiers {"isbn":"${ISBN}"}.`);
  });

  it("keeps the proposal with the Write gate off, and says writes are off", async () => {
    const result = await lookUp(await connect(shelf(), { writeEnabled: false }), 7);
    const found = z.object({ proposal: z.unknown(), writes_off_note: z.string() }).parse(result.structuredContent);
    expect(found.proposal).not.toBeNull();
    expect(found.writes_off_note).toContain("CALIBRE_MCP_ENABLE_WRITE");
    expect(textOf(result)).toContain(found.writes_off_note);
  });

  it("says why there is nothing to look the Book up by", async () => {
    const books = { [myBooks.id]: [aBook({ id: 7, title: "795731065", formats: ["CBZ"] })] };
    const result = await lookUp(await connect(shelf({ books })), 7);
    expect(result.structuredContent).toMatchObject({
      outcome: "no_lookup_key",
      key: null,
      tried: [],
      found: null,
      no_isbn_reason: "no_readable_format",
    });
    expect(textOf(result)).toContain("no_readable_format");
  });

  it("is refused as calibre_too_old below 9.19, while the ISBN tool and the checks still work", async () => {
    const info = { libraries: [myBooks], defaultLibraryId: myBooks.id, calibreVersion: aCalibreVersion("9.18.0") };
    const client = await connect(shelf({ info }));
    const result = await lookUp(client, 7);
    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(/^\[calibre_too_old\] .*needs Calibre 9\.19 or newer/);
    for (const [name, args] of [
      ["calibre_find_isbn", { book_id: 7 }],
      ["calibre_check_metadata", {}],
    ] as const) {
      const found = await client.callTool({ name, arguments: args });
      expect(found.isError, name).toBeFalsy();
    }
  });

  it("says a Calibre that refuses changes refuses the lookup, though it writes nothing", async () => {
    const result = await lookUp(await connect(shelf({ writeAccess: { access: "refused", reason: "Read-only" } })), 7);
    expect(textOf(result)).toMatch(/^\[write_access_denied\] .*refused the metadata lookup: /);
    expect(textOf(result)).not.toContain("refused the write");
  });
});

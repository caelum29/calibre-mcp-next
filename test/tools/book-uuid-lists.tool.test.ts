// Tool seam (#476): the write and Curation tools take a Book's uuid wherever they take its book_id, mixed
// with ids in a list. A uuid is looked up before anything else, so every result, Preview and Confirmation
// names Books by numeric id, and a uuid with no Book is reported as a missing id is.
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { NONCE_SOURCE } from "../../src/app/ports/runtime.js";
import type { JsonObject } from "../../src/domain/kernel/json.js";
import { err } from "../../src/domain/kernel/result.js";
import { parityGaps } from "../catalog/channel-parity.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { FakeNonceSource } from "../fakes/fake-nonce-source.js";
import { connectStdio, fakeSettings, type Connected } from "../helpers.js";

const open: Connected[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
});

const LIB = "test-library";
const DUNE = "0d6f0a3e-8a0e-4c1b-9a37-1f2e3d4c5b6a";
const EMMA = "c2a7e9d4-51b3-4f60-8e12-7b9a0c3d5e81";
const EMMA_COPY = "5b1f7c26-3d9e-4a84-b0c7-e6f2a1d80934";
const NO_BOOK = "uuid:11111111-2222-4333-8444-555555555555";

/** test-library with Emma (7), its copy (9) and Dune (42), and, when `two`, Work with a Dune of its own (5). */
function shelf({ two = false } = {}): FakeContentServer {
  const library = aLibrary({ id: LIB, name: LIB });
  const work = aLibrary({ id: "Work", name: "Work" });
  return new FakeContentServer({
    info: { libraries: two ? [library, work] : [library], defaultLibraryId: LIB },
    books: {
      [LIB]: [
        aBook({ id: 7, uuid: EMMA, title: "Emma", authors: ["Jane Austen"], formats: ["PDF"] }),
        aBook({ id: 9, uuid: EMMA_COPY, title: "Emma", authors: ["Jane Austen"], formats: ["EPUB"] }),
        aBook({ id: 42, uuid: DUNE, title: "Dune", authors: ["Frank Herbert"], rating: 3 }),
      ],
      Work: two ? [aBook({ id: 5, uuid: DUNE, title: "Dune", authors: ["Frank Herbert"] })] : [],
    },
  });
}

const TIMEOUT = { code: "timeout", retryable: true, url: "http://localhost:8080", attempts: 3 } as const;

type CallTool = (name: string, args: JsonObject) => ReturnType<Connected["client"]["callTool"]>;

/** A Write-gate-on connection over `server`; the first fence nonce is the same on each. */
async function connect(server: FakeContentServer, lines: string[] = []): Promise<CallTool> {
  const connected = await connectStdio({ pin: "2026-07-28" }, [], {
    server,
    settings: { ...fakeSettings, writeEnabled: true },
    logWriter: (line) => void lines.push(line),
    providerOverrides: [{ token: NONCE_SOURCE, value: new FakeNonceSource() }],
  });
  open.push(connected);
  return (name, args) => connected.client.callTool({ name, arguments: args });
}

const textOf = (result: { content?: unknown }): string =>
  z
    .array(z.object({ text: z.string() }))
    .parse(result.content)
    .map((block) => block.text)
    .join("\n");

const tokenOf = (result: { structuredContent?: unknown }): string =>
  z.object({ confirmation: z.string() }).parse(result.structuredContent).confirmation;

const uuidSearches = (server: FakeContentServer): string[] =>
  server.searches.map((search) => search.query).filter((query) => query.startsWith("uuid:"));

/** Each tool's call with its Books by id and the same call by uuid. */
const CASES: { name: string; byId: JsonObject; byUuid: JsonObject }[] = [
  { name: "calibre_update_book", byId: { book_id: 42, rating: 5 }, byUuid: { book_id: DUNE, rating: 5 } },
  {
    name: "calibre_update_books",
    byId: { book_ids: [42, 7, 999], rating: 5 },
    byUuid: { book_ids: [`uuid:${DUNE}`, 7, EMMA, 999], rating: 5 },
  },
  { name: "calibre_remove_books", byId: { book_ids: [42, 7] }, byUuid: { book_ids: [DUNE, 7, EMMA] } },
  {
    name: "calibre_merge_books",
    byId: { target_id: 7, source_ids: [9] },
    byUuid: { target_id: EMMA, source_ids: [EMMA_COPY] },
  },
  { name: "calibre_find_duplicates", byId: { book_ids: [7, 42] }, byUuid: { book_ids: [DUNE, EMMA, 42] } },
  { name: "calibre_check_metadata", byId: { book_ids: [7, 42] }, byUuid: { book_ids: [DUNE, 7] } },
  { name: "calibre_find_isbn", byId: { book_id: 42 }, byUuid: { book_id: DUNE } },
  { name: "calibre_lookup_metadata", byId: { book_id: 42 }, byUuid: { book_id: `uuid:${DUNE}` } },
];

describe("a call that names its Books by uuid", () => {
  it.each(CASES)("$name gives the result of the same call by id, after one uuid search", async (c) => {
    const [ids, uuids] = [shelf(), shelf()];
    const expected = await (await connect(ids))(c.name, c.byId);
    const result = await (await connect(uuids))(c.name, c.byUuid);
    expect(expected.isError).toBeFalsy();
    expect(result).toEqual(expected);
    expect(uuids.writes).toEqual(ids.writes);
    expect([uuidSearches(ids).length, uuidSearches(uuids).length]).toEqual([0, 1]);
  });

  it("writes the rating calibre_update_book was given to the uuid's Book", async () => {
    const server = shelf();
    await (
      await connect(server)
    )("calibre_update_book", { book_id: DUNE, rating: 5 });
    expect(server.writes).toMatchObject([{ libraryId: LIB, bookId: 42, changes: { rating: 5 } }]);
  });
});

describe("the uuid calibre_get_book gives", () => {
  it("names the same Book to calibre_update_book and in a list of calibre_remove_books", async () => {
    const server = shelf();
    const call = await connect(server);
    const got = await call("calibre_get_book", { book_id: 42 });
    const { uuid } = z.object({ book: z.object({ uuid: z.string() }) }).parse(got.structuredContent).book;
    const updated = await call("calibre_update_book", { book_id: uuid, rating: 5 });
    const removal = await call("calibre_remove_books", { book_ids: [7, uuid] });
    expect(updated.structuredContent).toMatchObject({ book_id: 42 });
    expect(removal.structuredContent).toMatchObject({ book_ids: [7, 42] });
  });
});

describe("the Confirmation of a Preview made by uuid", () => {
  const update = { book_ids: [DUNE, 7], rating: 5 };

  it.each([
    ["the same uuids", [DUNE, 7]],
    ["the numeric ids the Preview names", [7, 42]],
  ])("writes the previewed Books when the call repeats %s", async (_, book_ids) => {
    const server = shelf();
    const call = await connect(server);
    const preview = await call("calibre_update_books", update);
    expect(preview.structuredContent).toMatchObject({ outcome: "preview", book_ids: [7, 42] });
    const applied = await call("calibre_update_books", { ...update, book_ids, confirmation: tokenOf(preview) });
    expect(applied.structuredContent).toMatchObject({ outcome: "updated", applied: [7, 42] });
    expect(server.writes.map((write) => write.bookId)).toEqual([7, 42]);
  });

  it("removes the previewed Books", async () => {
    const server = shelf();
    const call = await connect(server);
    const args = { book_ids: [DUNE, 7] };
    const confirmation = tokenOf(await call("calibre_remove_books", args));
    await call("calibre_remove_books", { ...args, confirmation });
    expect(server.deletions).toEqual([{ libraryId: LIB, bookIds: [42, 7] }]);
  });

  it("merges the previewed Books", async () => {
    const server = shelf();
    const call = await connect(server);
    const args = { target_id: DUNE, source_ids: [EMMA] };
    const preview = await call("calibre_merge_books", args);
    expect(preview.structuredContent).toMatchObject({ target_id: 42, source_ids: [7] });
    await call("calibre_merge_books", { ...args, confirmation: tokenOf(preview) });
    expect(server.deletions).toEqual([{ libraryId: LIB, bookIds: [7] }]);
  });

  it("is refused for another Book's uuid", async () => {
    const server = shelf();
    const call = await connect(server);
    const confirmation = tokenOf(await call("calibre_remove_books", { book_ids: [DUNE] }));
    const refused = await call("calibre_remove_books", { book_ids: [EMMA], confirmation });
    expect(textOf(refused)).toContain("[confirmation_invalid]");
    expect(server.deletions).toEqual([]);
  });

  it("is refused before any request when it is not one this server signed", async () => {
    const server = shelf();
    const call = await connect(server);
    const refused = await call("calibre_remove_books", { book_ids: [DUNE], confirmation: "made.up" });
    expect(textOf(refused)).toContain("[confirmation_invalid]");
    expect(server.searches).toEqual([]);
  });

  it("looks the uuid up in the Library the Confirmation names", async () => {
    const server = shelf({ two: true });
    const call = await connect(server);
    const confirmation = tokenOf(await call("calibre_remove_books", { book_ids: [DUNE], library_id: "Work" }));
    await call("calibre_remove_books", { book_ids: [DUNE], confirmation });
    expect(server.deletions).toEqual([{ libraryId: "Work", bookIds: [5] }]);
  });

  it("is refused for the same uuid in another Library", async () => {
    const server = shelf({ two: true });
    const call = await connect(server);
    const confirmation = tokenOf(await call("calibre_remove_books", { book_ids: [DUNE], library_id: "Work" }));
    const refused = await call("calibre_remove_books", { book_ids: [DUNE], library_id: LIB, confirmation });
    expect(textOf(refused)).toContain("[confirmation_invalid]");
    expect(server.deletions).toEqual([]);
  });
});

describe("a write by uuid that names no Library while two are served", () => {
  it.each([
    ["calibre_update_book", { book_id: DUNE, rating: 5 }],
    ["calibre_remove_books", { book_ids: [DUNE] }],
  ])("%s is refused before the uuid is looked up", async (name, args) => {
    const server = shelf({ two: true });
    expect(textOf(await (await connect(server))(name, args))).toContain("[library_not_found]");
    expect(server.searches).toEqual([]);
  });
});

describe("a uuid with no Book", () => {
  it.each([
    ["calibre_update_books", { rating: 5 }, `Not found in Library ${LIB}, so left out: 999, ${NO_BOOK}.`],
    ["calibre_remove_books", {}, `Not found in Library ${LIB}, so left out: 999, ${NO_BOOK}.`],
    ["calibre_find_duplicates", {}, `No Book has book_ids 999, ${NO_BOOK}.`],
    ["calibre_check_metadata", {}, `No Book has book_ids 999, ${NO_BOOK}.`],
  ])("is named as given by %s, beside a missing id, in both channels", async (name, args, line) => {
    const result = await (await connect(shelf()))(name, { ...args, book_ids: [42, 999, NO_BOOK] });
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toMatchObject({ not_found: [999, NO_BOOK] });
    expect(textOf(result)).toContain(line);
    expect(parityGaps(result.structuredContent ?? {}, textOf(result))).toEqual([]);
  });

  it.each([
    ["calibre_update_book", { book_id: NO_BOOK, rating: 5 }],
    ["calibre_find_isbn", { book_id: NO_BOOK }],
    ["calibre_lookup_metadata", { book_id: NO_BOOK }],
    ["calibre_update_books", { book_ids: [NO_BOOK], rating: 5 }],
    ["calibre_remove_books", { book_ids: [NO_BOOK] }],
    ["calibre_merge_books", { target_id: 7, source_ids: [NO_BOOK] }],
    ["calibre_merge_books", { target_id: NO_BOOK, source_ids: [7] }],
  ])("is book_not_found from %s when it is the Book the call needs", async (name, args) => {
    const server = shelf();
    const lines: string[] = [];
    const result = await (await connect(server, lines))(name, args);
    expect(textOf(result)).toContain(`[book_not_found] Library ${LIB} has no Book with id ${NO_BOOK}.`);
    expect([server.writes, server.deletions]).toEqual([[], []]);
    // The Server log names Books by numeric id only, and the Library the call resolved.
    const logged = lines.find((line) => line.includes('"tool call"')) ?? "";
    expect([logged.includes(`"libraryId":"${LIB}"`), /"bookIds":\[[^\]]*"/.test(logged)]).toEqual([true, false]);
  });

  it.each(["calibre_find_duplicates", "calibre_check_metadata"])(
    "never makes %s run over the whole Library when it is all book_ids names",
    async (name) => {
      const result = await (await connect(shelf()))(name, { book_ids: [NO_BOOK] });
      expect(result.structuredContent).toMatchObject({ book_ids: [NO_BOOK], not_found: [NO_BOOK], total: 0 });
    },
  );
});

describe("calibre_merge_books with Books that are not there", () => {
  it("names a missing id beside a uuid with no Book in one error", async () => {
    const args = { target_id: 7, source_ids: [999, NO_BOOK] };
    const result = await (await connect(shelf()))("calibre_merge_books", args);
    expect(textOf(result)).toContain(`[book_not_found] Library ${LIB} has no Book with id 999, ${NO_BOOK}.`);
  });
});

describe("calibre_merge_books with one Book named two ways", () => {
  it("is refused, as the target_id is in source_ids", async () => {
    const result = await (await connect(shelf()))("calibre_merge_books", { target_id: 7, source_ids: [EMMA, 9] });
    expect(textOf(result)).toContain("[invalid_input] Book 7 is target_id and in source_ids too.");
  });
});

const cursorOf = (result: { structuredContent?: unknown }): string =>
  z.object({ next_cursor: z.string() }).parse(result.structuredContent).next_cursor;

describe("a Cursor of a run over uuids", () => {
  const run = { book_ids: [DUNE, EMMA, NO_BOOK], limit: 1 };

  it.each<[string, JsonObject]>([
    ["alone", {}],
    ["with the same uuids", { book_ids: run.book_ids }],
    ["with ids in place of the uuids", { book_ids: [7, 42, NO_BOOK] }],
  ])("continues calibre_check_metadata %s, still naming the uuid with no Book", async (_, repeated) => {
    const call = await connect(shelf());
    const cursor = cursorOf(await call("calibre_check_metadata", run));
    const next = await call("calibre_check_metadata", { ...repeated, limit: 1, cursor });
    expect(next.structuredContent).toMatchObject({ offset: 1, book_ids: [7, 42, NO_BOOK], not_found: [NO_BOOK] });
  });

  it("is refused by calibre_check_metadata with another Book's uuid", async () => {
    const call = await connect(shelf());
    const cursor = cursorOf(await call("calibre_check_metadata", run));
    const refused = await call("calibre_check_metadata", { book_ids: [EMMA_COPY], limit: 1, cursor });
    expect(textOf(refused)).toContain("[invalid_cursor] This cursor continues a different check run");
  });

  it("continues calibre_find_duplicates with the same uuids, and is refused with another's", async () => {
    // two pairs of copies, so two pages of one group
    const books = [
      aBook({ id: 1, uuid: DUNE, title: "Dune" }),
      aBook({ id: 2, title: "Dune" }),
      aBook({ id: 3, uuid: EMMA, title: "Emma" }),
      aBook({ id: 4, title: "Emma" }),
    ];
    const library = aLibrary({ id: LIB, name: LIB });
    const pairs = await connect(
      new FakeContentServer({ info: { libraries: [library], defaultLibraryId: LIB }, books: { [LIB]: books } }),
    );
    const cursor = cursorOf(await pairs("calibre_find_duplicates", { book_ids: [EMMA, DUNE], limit: 1 }));
    const next = await pairs("calibre_find_duplicates", { book_ids: [EMMA, DUNE], limit: 1, cursor });
    expect(next.structuredContent).toMatchObject({ groups: [{ books: [{ book_id: 3 }, { book_id: 4 }] }] });
    const refused = await pairs("calibre_find_duplicates", { book_ids: [EMMA], limit: 1, cursor });
    expect(textOf(refused)).toContain("[invalid_cursor] This cursor continues a different run");
  });
});

describe("a Cursor of a run over a uuid and an id", () => {
  it("continues with the same mixed list", async () => {
    const call = await connect(shelf());
    const book_ids = [7, DUNE];
    const cursor = cursorOf(await call("calibre_check_metadata", { book_ids, limit: 1 }));
    const next = await call("calibre_check_metadata", { book_ids, limit: 1, cursor });
    expect(next.structuredContent).toMatchObject({ offset: 1, book_ids: [7, 42] });
  });

  it("is refused with another id before any request", async () => {
    const server = shelf();
    const call = await connect(server);
    const cursor = cursorOf(await call("calibre_check_metadata", { book_ids: [7, DUNE], limit: 1 }));
    server.failWith(TIMEOUT);
    const refused = await call("calibre_check_metadata", { book_ids: [9], limit: 1, cursor });
    expect(textOf(refused)).toContain("[invalid_cursor]");
  });
});

describe("a uuid search the Content Server does not answer", () => {
  it.each(CASES)("is the failure $name reports, and nothing is written", async ({ name, byUuid }) => {
    const server = shelf();
    server.failSearchWith(TIMEOUT);
    const result = await (await connect(server))(name, byUuid);
    expect(textOf(result)).toContain("[timeout]");
    expect([server.writes, server.deletions]).toEqual([[], []]);
  });
});

describe("the requests of a call", () => {
  it.each(["calibre_check_metadata", "calibre_find_duplicates"])(
    "never make %s run over the whole Library when only the uuid search fails",
    async (name) => {
      const server = shelf();
      const search = server.search.bind(server);
      server.search = (libraryId, query, page) =>
        query.startsWith("uuid:") ? Promise.resolve(err(TIMEOUT)) : search(libraryId, query, page);
      expect(textOf(await (await connect(server))(name, { book_ids: [DUNE] }))).toContain("[timeout]");
    },
  );

  it("are none for ids with a Confirmation of another call", async () => {
    const server = shelf();
    const call = await connect(server);
    const confirmation = tokenOf(await call("calibre_remove_books", { book_ids: [42] }));
    server.failWith(TIMEOUT);
    const refused = await call("calibre_remove_books", { book_ids: [7], confirmation });
    expect(textOf(refused)).toContain("[confirmation_invalid]");
  });

  it("never ask Calibre for a Book by a uuid it does not have", async () => {
    const server = shelf();
    const read = server.bookSummaries.bind(server);
    const asked: unknown[] = [];
    server.bookSummaries = (libraryId, ids) => {
      asked.push(...ids);
      return read(libraryId, ids);
    };
    await (
      await connect(server)
    )("calibre_merge_books", { target_id: 7, source_ids: [EMMA_COPY, NO_BOOK] });
    expect(asked.filter((id) => typeof id !== "number")).toEqual([]);
  });
});

describe("the parameters that name Books", () => {
  it("list a uuid as allowed, and stay required where they were", async () => {
    const connected = await connectStdio({ pin: "2026-07-28" }, [], {
      settings: { ...fakeSettings, writeEnabled: true },
    });
    open.push(connected);
    const { tools } = await connected.client.listTools();
    const params = tools.flatMap(({ name, inputSchema }) =>
      ["book_id", "book_ids", "target_id", "source_ids"].flatMap((param) => {
        const schema = inputSchema.properties?.[param];
        if (schema === undefined) return [];
        const says = [JSON.stringify(schema).includes('"type":"string"'), JSON.stringify(schema).includes("uuid")];
        return [{ param: `${name} ${param}`, says, required: inputSchema.required?.includes(param) ?? false }];
      }),
    );
    expect(params.filter(({ says }) => says.includes(false))).toEqual([]);
    expect(params.filter(({ required }) => !required).map(({ param }) => param)).toEqual([
      "calibre_search_annotations book_id",
      "calibre_get_figures book_id",
      "calibre_check_metadata book_ids",
      "calibre_find_duplicates book_ids",
      "calibre_update_books book_ids",
    ]);
  });
});

// #430: the Content Server adapter reads Calibre's datatype into the closed set Calibre gives today.
// A datatype Calibre adds later shows as text and writes one `unknown datatype` Server log record;
// a recorded column keeps its own datatype and writes none.
import { afterEach, describe, expect, it } from "vitest";
import { createContentServer } from "../../../src/adapters/content-server/content-server.js";
import { parseCustomColumns } from "../../../src/adapters/content-server/field-metadata-json.js";
import { FakeServerLog } from "../../fakes/fake-server-log.js";
import { startReplayServer, type ReplayOptions, type ReplayServer } from "../../fakes/replay-server.js";
import { fakeSettings } from "../../helpers.js";

const started: ReplayServer[] = [];
afterEach(async () => {
  await Promise.all(started.splice(0).map((s) => s.close()));
});

async function adapter(options?: ReplayOptions) {
  const replay = await startReplayServer(options);
  started.push(replay);
  const log = new FakeServerLog();
  return { server: createContentServer({ ...fakeSettings, serverUrl: replay.url }, log), log };
}

const place = { name: "Place", datatype: "geo", "#value#": "50.45,30.52" };

const book = (id: number) => ({
  title: "A",
  uuid: `u${id}`,
  authors: ["B"],
  formats: ["epub"],
  tags: [],
  last_modified: "2026-01-01T00:00:00+00:00",
  timestamp: "2025-12-31T00:00:00+00:00",
  user_metadata: { "#place": place },
});

/** Calibre's answers with a `#place` column of a datatype it does not have today. */
const withPlace: ReplayOptions = {
  intercept: (target) => {
    if (target.startsWith("/ajax/book/")) return { body: JSON.stringify(book(7)) };
    if (target.startsWith("/ajax/books/")) return { body: JSON.stringify({ 7: book(7), 8: book(8) }) };
    if (target.startsWith("/interface-data/init")) {
      return { body: JSON.stringify({ field_metadata: { "#place": { ...place, is_custom: true } } }) };
    }
    return undefined;
  },
};

const unknownPlace = { libraryId: "test-library", column: "#place", datatype: "geo" };

describe("a custom column of a datatype Calibre does not have today", () => {
  it("shows in a Book as text, with Calibre's value", async () => {
    const { server } = await adapter(withPlace);
    const result = await server.book("test-library", 7);
    expect(result.ok && result.value?.customFields).toEqual([
      { key: "#place", name: "Place", datatype: "text", value: "50.45,30.52" },
    ]);
  });

  it("is listed among the Library's Custom columns as text", async () => {
    const { server } = await adapter(withPlace);
    const result = await server.customColumns("test-library");
    expect(result).toEqual({ ok: true, value: [{ key: "#place", datatype: "text", name: "Place" }] });
  });

  it("writes one warning naming the Library, the column and Calibre's datatype", async () => {
    const { server, log } = await adapter(withPlace);
    await server.book("test-library", 7);
    expect(log.unknownDatatypes).toEqual([unknownPlace]);
  });

  it("writes that warning once however many Books and reads carry the column", async () => {
    const { server, log } = await adapter(withPlace);
    await server.book("test-library", 7);
    await server.bookSummaries("test-library", [7, 8]);
    await server.customColumns("test-library");
    expect(log.unknownDatatypes).toEqual([unknownPlace]);
  });
});

describe("unknown datatypes in more than one column or Library", () => {
  const two: ReplayOptions = {
    intercept: (target) => {
      if (!target.startsWith("/interface-data/init")) return undefined;
      const metadata = {
        "#place": { ...place, is_custom: true },
        "#route": { name: "Route", datatype: "track", is_custom: true },
      };
      return { body: JSON.stringify({ field_metadata: metadata }) };
    },
  };

  it("writes one warning per column and per Library", async () => {
    const { server, log } = await adapter(two);
    await server.customColumns("test-library");
    await server.customColumns("other");
    expect(log.unknownDatatypes).toEqual([
      unknownPlace,
      { libraryId: "test-library", column: "#route", datatype: "track" },
      { ...unknownPlace, libraryId: "other" },
      { libraryId: "other", column: "#route", datatype: "track" },
    ]);
  });
});

describe("the field metadata read alone, with no log to name it in", () => {
  it("still reads a datatype Calibre does not have today as text", () => {
    const json = { field_metadata: { "#place": { ...place, is_custom: true } } };
    expect(parseCustomColumns(json)).toEqual([{ key: "#place", datatype: "text", name: "Place" }]);
  });
});

describe("a recorded custom column", () => {
  const recorded = [
    ["#label", "composite"],
    ["#my_rating", "rating"],
    ["#owned", "bool"],
    ["#price", "float"],
    ["#progress", "int"],
    ["#read", "datetime"],
    ["#reading_list", "series"],
    ["#review", "comments"],
    ["#shelf", "text"],
    ["#status", "enumeration"],
  ];

  it("keeps its datatype in a Book, and writes no warning", async () => {
    const { server, log } = await adapter();
    const result = await server.book("test-library", 12);
    expect(result.ok && result.value?.customFields.map((f) => [f.key, f.datatype])).toEqual(recorded);
    expect(log.unknownDatatypes).toEqual([]);
  });

  it("keeps its datatype among the Library's Custom columns, and writes no warning", async () => {
    const { server, log } = await adapter();
    const result = await server.customColumns("test-library");
    expect(result.ok && result.value.map((c) => [c.key, c.datatype])).toEqual(recorded);
    expect(log.unknownDatatypes).toEqual([]);
  });
});

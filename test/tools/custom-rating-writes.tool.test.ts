// Tool seam (#398, Deviation 1b of #401): a custom rating is written in stars, as calibre_get_book
// reads it and as the Book's own rating is written. The update tools run over the real adapters on
// the replay server: Book 3's recorded #my_rating is 9, 4½ stars; no recording holds a custom rating
// write, so set-fields is answered by hand as Calibre answers it (a flat `#key`, the 0–10 value).
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { createContentServerPorts } from "../../src/adapters/content-server/content-server-writes.js";
import type { JsonObject } from "../../src/domain/kernel/json.js";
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

/** set-fields' answer for Book 3 with `#my_rating` stored as `stored` (0–10), as Calibre gives it. */
const answerWith = (stored: number) =>
  JSON.stringify({ "3": { title: "The Adventures of Sherlock Holmes", "#my_rating": stored } });

/** An MCP client over the real ports on the replay server, set-fields answered with `stored`. */
async function overReplay(stored: number) {
  const replay = await startReplayServer({
    intercept: (target, _attempt, method) =>
      method === "POST" && target.startsWith("/cdb/set-fields/")
        ? { status: 200, body: answerWith(stored) }
        : undefined,
  });
  replays.push(replay);
  const settings = { ...fakeSettings, serverUrl: replay.url, writeEnabled: true };
  const { server, writes } = createContentServerPorts(settings);
  const connected = await connectStdio({ pin: "2026-07-28" }, [], { settings, server, writes });
  open.push(connected);
  const sent = () =>
    replay.requests
      .filter((r) => r.method === "POST")
      .map(
        (r) =>
          z.object({ changes: z.record(z.string(), z.unknown()) }).parse(JSON.parse(new TextDecoder().decode(r.body)))
            .changes,
      );
  return { client: connected.client, sent };
}

const confirmationOf = (structured: unknown) => z.object({ confirmation: z.string() }).parse(structured).confirmation;

describe("writing a custom rating in stars (#398)", () => {
  it("calibre_update_book sends 5 stars as Calibre's 10 and reports 4.5 → 5", async () => {
    const { client, sent } = await overReplay(10);
    const result = await client.callTool({
      name: "calibre_update_book",
      arguments: { book_id: 3, library_id: "test-library", custom_fields: { "#my_rating": 5 } },
    });
    expect(sent()).toEqual([{ "#my_rating": 10 }]);
    expect(result.structuredContent).toMatchObject({ changed: [{ field: "#my_rating", before: 4.5, after: 5 }] });
    expect(textOf(result)).toContain("- #my_rating: 4.5 → 5");
  });

  it("calibre_update_books previews 4.5 → 5 and sends Calibre's 10 on the confirmed call", async () => {
    const { client, sent } = await overReplay(10);
    const args: JsonObject = { library_id: "test-library", book_ids: [3], custom_fields: { "#my_rating": 5 } };
    const preview = await client.callTool({ name: "calibre_update_books", arguments: args });
    expect(textOf(preview)).toContain("- Book 3: #my_rating 4.5 → 5 (");
    await client.callTool({
      name: "calibre_update_books",
      arguments: { ...args, confirmation: confirmationOf(preview.structuredContent) },
    });
    expect(sent()).toEqual([{ "#my_rating": 10 }]);
  });
});

describe("a custom rating Calibre would not store as asked (#398)", () => {
  const library = aLibrary({ id: "test-library", name: "test-library" });
  const rated = aBook({
    id: 3,
    title: "The Adventures of Sherlock Holmes",
    customFields: [{ key: "#my_rating", name: "My rating", datatype: "rating", value: 4.5 }],
  });

  it.each([
    [3.3, "#my_rating 3.3"],
    [6, "#my_rating 6"],
    ["four", '#my_rating "four"'],
    ["", '#my_rating ""'],
    [" ", '#my_rating " "'],
    [true, "#my_rating true"],
    [["4"], '#my_rating ["4"]'],
    ["Infinity", '#my_rating "Infinity"'],
  ])("refuses %j before writing, as the Book's own rating", async (value, named) => {
    const server = new FakeContentServer({
      info: { libraries: [library], defaultLibraryId: library.id },
      books: { [library.id]: [rated] },
    });
    const connected = await connectStdio({ pin: "2026-07-28" }, [], {
      server,
      settings: { ...fakeSettings, writeEnabled: true },
    });
    open.push(connected);
    const result = await connected.client.callTool({
      name: "calibre_update_book",
      arguments: { book_id: 3, library_id: "test-library", custom_fields: { "#my_rating": value } },
    });
    expect(textOf(result)).toBe(
      `[invalid_input] ${named} is not a rating Calibre stores. Pass 0 to 5 in half steps (3.5); 0 clears it.`,
    );
    expect(server.writes).toEqual([]);
  });
});

describe("calibre_update_books and a custom rating Calibre would not store as asked (#398)", () => {
  it("refuses #my_rating 3.3 before any Preview", async () => {
    const library = aLibrary({ id: "test-library", name: "test-library" });
    const rated = aBook({
      id: 3,
      customFields: [{ key: "#my_rating", name: "My rating", datatype: "rating", value: 4.5 }],
    });
    const server = new FakeContentServer({
      info: { libraries: [library], defaultLibraryId: library.id },
      books: { [library.id]: [rated] },
    });
    const connected = await connectStdio({ pin: "2026-07-28" }, [], {
      server,
      settings: { ...fakeSettings, writeEnabled: true },
    });
    open.push(connected);
    const result = await connected.client.callTool({
      name: "calibre_update_books",
      arguments: { library_id: "test-library", book_ids: [3], custom_fields: { "#my_rating": 3.3 } },
    });
    expect(textOf(result)).toBe(
      "[invalid_input] #my_rating 3.3 is not a rating Calibre stores. Pass 0 to 5 in half steps (3.5); 0 clears it.",
    );
  });
});

describe("a custom rating given as a numeric string, as the Book's own rating takes it (#398)", () => {
  it.each([
    ["4", 4],
    [" 3.5 ", 3.5],
  ])("takes %j for #my_rating as %d stars", async (value, stars) => {
    const library = aLibrary({ id: "test-library", name: "test-library" });
    const rated = aBook({
      id: 3,
      customFields: [{ key: "#my_rating", name: "My rating", datatype: "rating", value: 4.5 }],
    });
    const server = new FakeContentServer({
      info: { libraries: [library], defaultLibraryId: library.id },
      books: { [library.id]: [rated] },
    });
    const connected = await connectStdio({ pin: "2026-07-28" }, [], {
      server,
      settings: { ...fakeSettings, writeEnabled: true },
    });
    open.push(connected);
    await connected.client.callTool({
      name: "calibre_update_book",
      arguments: { book_id: 3, library_id: "test-library", custom_fields: { "#my_rating": value } },
    });
    expect(server.writes).toMatchObject([{ method: "setFields", changes: { "#my_rating": stars } }]);
  });

  it('sends Book 3\'s "4" to Calibre as 8', async () => {
    const { client, sent } = await overReplay(8);
    await client.callTool({
      name: "calibre_update_book",
      arguments: { book_id: 3, library_id: "test-library", custom_fields: { "#my_rating": "4" } },
    });
    expect(sent()).toEqual([{ "#my_rating": 8 }]);
  });
});

describe("clearing a custom rating (#398)", () => {
  it.each([null, 0, "0"])("takes %j for #my_rating and clears it", async (value) => {
    const library = aLibrary({ id: "test-library", name: "test-library" });
    const rated = aBook({
      id: 3,
      customFields: [{ key: "#my_rating", name: "My rating", datatype: "rating", value: 4.5 }],
    });
    const server = new FakeContentServer({
      info: { libraries: [library], defaultLibraryId: library.id },
      books: { [library.id]: [rated] },
    });
    const connected = await connectStdio({ pin: "2026-07-28" }, [], {
      server,
      settings: { ...fakeSettings, writeEnabled: true },
    });
    open.push(connected);
    await connected.client.callTool({
      name: "calibre_update_book",
      arguments: { book_id: 3, library_id: "test-library", custom_fields: { "#my_rating": value } },
    });
    // Calibre stores 0 as none, so 0 is sent as the null a re-read gives back
    expect(server.writes).toMatchObject([{ method: "setFields", changes: { "#my_rating": null } }]);
  });
});

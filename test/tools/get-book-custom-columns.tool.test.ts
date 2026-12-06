// Tool seam (#398): calibre_get_book shows each custom value of the Test library's Books as Calibre
// means it, read by the real adapter from the #397 recordings: no "None" for an unset date, a custom
// Rating in stars, a series-like column with its number.
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { createContentServer } from "../../src/adapters/content-server/content-server.js";
import { parityGaps } from "../catalog/channel-parity.js";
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

/** calibre_get_book on Test library Book `id`, over the replay server. */
async function getBook(id: number) {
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

describe("calibre_get_book on the Test library's custom columns (#398)", () => {
  it("shows Book 4's unset custom date as a dash and null, never None", async () => {
    const { result, text } = await getBook(4);
    expect(text).toContain("Read (#read): —");
    expect(text).not.toContain("None");
    expect(result.structuredContent).toMatchObject({
      book: { custom_fields: expect.arrayContaining([{ key: "#read", name: "Read", value: null }]) },
    });
    expect(parityGaps(result.structuredContent, text)).toEqual([]);
  });

  it("shows Book 12's custom Rating in stars, as its own Rating, and its reading list with its number", async () => {
    const { result, text } = await getBook(12);
    expect(text.split("\n")).toEqual(
      expect.arrayContaining([
        "Rating: 5 of 5 stars",
        "My rating (#my_rating): 3 of 5 stars",
        "Reading list (#reading_list): Maths [1]",
      ]),
    );
    expect(result.structuredContent).toMatchObject({
      book: {
        custom_fields: expect.arrayContaining([
          { key: "#my_rating", name: "My rating", value: 3 },
          { key: "#reading_list", name: "Reading list", value: "Maths", index: 1 },
        ]),
      },
    });
    expect(parityGaps(result.structuredContent, text)).toEqual([]);
  });

  it("shows Book 4's unset custom Rating and reading list as a dash, and Book 12's other values as they are", async () => {
    const unset = (await getBook(4)).text.split("\n");
    expect(unset).toEqual(expect.arrayContaining(["My rating (#my_rating): —", "Reading list (#reading_list): —"]));
    expect((await getBook(12)).text.split("\n")).toEqual(
      expect.arrayContaining(["Progress (#progress): 0", "Price (#price): 0", "Status (#status): to read"]),
    );
  });

  it("shows Book 3's half-star custom Rating as 4.5 stars", async () => {
    const { text } = await getBook(3);
    expect(text).toContain("My rating (#my_rating): 4.5 of 5 stars");
  });
});

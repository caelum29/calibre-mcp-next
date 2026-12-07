// Tool seam (#393): calibre_get_book and the Book card show Published as the day the human set in
// Calibre, read by the real adapter from the Test library recordings, not Calibre's UTC instant.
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

const handleOf = (result: { structuredContent?: unknown }): string =>
  z.object({ widget_handle: z.string() }).parse(result.structuredContent).widget_handle;

/** An MCP client over the replay server of the Test library. */
async function connect(): Promise<Connected["client"]> {
  const replay = await startReplayServer();
  replays.push(replay);
  const settings = { ...fakeSettings, serverUrl: replay.url };
  const connected = await connectStdio({ pin: "2026-07-28" }, [], {
    settings,
    serverWith: () => createContentServer(settings),
  });
  open.push(connected);
  return connected.client;
}

const getBook = (client: Connected["client"], id: number) =>
  client.callTool({ name: "calibre_get_book", arguments: { book_id: id, library_id: "test-library" } });

describe("calibre_get_book shows Published as the day the human set (#393)", () => {
  it("should_show_book_8_as_published_on_1998_06_01_in_the_text_and_structured_content", async () => {
    const result = await getBook(await connect(), 8);
    const text = textOf(result);
    expect(text.split("\n")).toContain("Published: 1998-06-01");
    expect(result.structuredContent).toMatchObject({ book: { published: "1998-06-01" } });
    expect(parityGaps(result.structuredContent, text)).toEqual([]);
  });

  it.each([
    [3, "1892-10-14"],
    [4, "1998-07-01"],
    [5, "2004-03-01"],
    [7, "2004-08-11"],
    [10, "1997-03-01"],
    [12, "2018-12-31"],
    [14, "1996-09-02"],
    [15, "2004-05-02"],
  ])("should_show_book_%i_as_published_on_%s", async (id, day) => {
    const result = await getBook(await connect(), id);
    expect(result.structuredContent).toMatchObject({ book: { published: day } });
  });

  it("should_show_book_9_without_a_pubdate_as_a_dash_and_null", async () => {
    const result = await getBook(await connect(), 9);
    expect(textOf(result).split("\n")).toContain("Published: —");
    expect(result.structuredContent).toMatchObject({ book: { published: null } });
  });

  it("should_give_the_book_card_of_book_8_the_same_day", async () => {
    const client = await connect();
    const found = await getBook(client, 8);
    const card = await client.callTool({ name: "calibre_book_card", arguments: { handle: handleOf(found) } });
    expect(card.structuredContent).toMatchObject({ book: { book_id: 8, published: "1998-06-01" } });
  });
});

// Tool seam (#498): what the model reads when an expression names a Saved search or Virtual library the
// Library lacks, over the recorded Test library. It takes the place of the Old server's unknown-Bundle test.
import { afterEach, describe, expect, it } from "vitest";
import { createContentServer } from "../../src/adapters/content-server/content-server.js";
import { startReplayServer, type ReplayServer } from "../fakes/replay-server.js";
import { connectStdio, fakeSettings, type Connected } from "../helpers.js";

const open: Connected[] = [];
const replays: ReplayServer[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
  await Promise.all(replays.splice(0).map((r) => r.close()));
});

/** The error text of one call; Calibre's 500 stands in for an expression no recording has. */
async function errorOf(name: string, args: { query: string; within?: string }): Promise<string> {
  const replay = await startReplayServer({
    intercept: (target) => (target.includes("NoSuchName") ? { status: 500 } : undefined),
  });
  replays.push(replay);
  const connected = await connectStdio({ pin: "2026-07-28" }, [], {
    server: createContentServer({ ...fakeSettings, serverUrl: replay.url }),
  });
  open.push(connected);
  const result = await connected.client.callTool({ name, arguments: args });
  expect(result.isError).toBe(true);
  return result.content.map((c) => (c.type === "text" ? c.text : "")).join("\n");
}

describe("an unknown Saved search or Virtual library name (#498)", () => {
  it.each(["calibre_find_books", "calibre_check_metadata"])(
    "is invalid_query from %s, with the names",
    async (tool) => {
      const text = await errorOf(tool, { query: 'search:"=NoSuchName"' });
      expect(text).toMatch(/^\[invalid_query\] /);
      expect(text).toContain('search:"=NoSuchName" names no Saved search this Library has.');
      expect(text).toContain('Its Saved searches: "Detective stories".');
      expect(text).not.toMatch(/parenthes/);
    },
  );

  it("is invalid_input about within from calibre_search_full_text, with the names", async () => {
    const text = await errorOf("calibre_search_full_text", { query: "darcy", within: 'vl:"NoSuchName"' });
    expect(text).toMatch(/^\[invalid_input\] Calibre could not parse `within` /);
    expect(text).toContain('vl:"NoSuchName" names no Virtual library this Library has.');
    expect(text).toContain('Its Virtual libraries: "Leisure reading".');
  });
});

it("calibre_find_books' description says how to scope to a Saved search and a Virtual library (#498)", async () => {
  const connected = await connectStdio({ pin: "2026-07-28" });
  open.push(connected);
  const { tools } = await connected.client.listTools();
  expect(tools.find(({ name }) => name === "calibre_find_books")?.description).toContain(
    'search:"=Name" scopes to a Saved search, vl:"Name" to a Virtual library.',
  );
});

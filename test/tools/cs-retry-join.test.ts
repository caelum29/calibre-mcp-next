// One MCP client check for #70: a Content Server retry during a tool call is written with the same
// `call` as that call's `tool call` line, though the Content Server adapter never handles the id.
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { createContentServer } from "../../src/adapters/content-server/content-server.js";
import { createJsonlLog } from "../../src/adapters/log/jsonl-log.js";
import { ManualTimeouts } from "../fakes/manual-timeouts.js";
import { startReplayServer, type ReplayServer } from "../fakes/replay-server.js";
import { connectStdio, fakeSettings, type Connected } from "../helpers.js";

const PREFIX = "[calibre-mcp] ";
const LINE = z.object({ lvl: z.string(), msg: z.string(), tool: z.string().optional(), call: z.string().optional() });

const open: Connected[] = [];
const replays: ReplayServer[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
  await Promise.all(replays.splice(0).map((r) => r.close()));
});

describe("a retried calibre_find_books", () => {
  it("writes its cs retry lines with the call id of its tool call line", async () => {
    const timeouts = new ManualTimeouts();
    const replay = await startReplayServer({
      intercept: (target, attempt) =>
        target.includes("query=") && attempt === 1 ? timeouts.holdAndExpire() : undefined,
    });
    replays.push(replay);
    const raw: string[] = [];
    const write = (line: string): void => void raw.push(line);
    const log = createJsonlLog({ write, now: () => new Date(0), pid: 1, home: "", logLevel: "debug" });
    const server = createContentServer({ ...fakeSettings, serverUrl: replay.url, maxRetries: 2 }, log, timeouts.signal);
    const connected = await connectStdio({ pin: "2026-07-28" }, [], { server, logWriter: write });
    open.push(connected);
    const result = await connected.client.callTool({
      name: "calibre_find_books",
      arguments: { query: 'tags:"detective' },
    });
    expect(result.isError).toBeFalsy();
    const lines = raw.map((l) => LINE.parse(JSON.parse(l.slice(PREFIX.length))));
    const retries = lines.filter((l) => l.msg === "cs retry");
    const closing = lines.filter((l) => l.msg === "tool call");
    expect(retries).toHaveLength(1);
    expect(closing).toHaveLength(1);
    expect(retries[0]).toMatchObject({ lvl: "warn", tool: "calibre_find_books", call: closing[0]?.call });
  });
});

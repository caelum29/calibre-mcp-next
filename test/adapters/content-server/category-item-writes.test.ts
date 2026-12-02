// Calibre's `items` command over HTTP (#240): what the adapter sends, and what it makes of each reply
// Calibre 9.19 gives (cmd_items.py and srv/cdb.py). The replies here are hand-made from that source.
// The contract suite replays the recorded ones.
import { afterEach, describe, expect, it } from "vitest";
import { createContentServerPorts } from "../../../src/adapters/content-server/content-server-writes.js";
import { startReplayServer, type Canned, type ReplayServer } from "../../fakes/replay-server.js";

const started: ReplayServer[] = [];
afterEach(async () => {
  await Promise.all(started.splice(0).map((s) => s.close()));
});

/** The write port over a server that gives every request `answer`. */
async function writesAnswered(answer: Canned) {
  const replay = await startReplayServer({ intercept: () => answer });
  started.push(replay);
  const { writes } = createContentServerPorts({
    serverUrl: replay.url,
    requestTimeoutMs: 1000,
    maxRetries: 2,
    retryBaseDelayMs: 1,
    totalDeadlineMs: 5000,
  });
  return { replay, writes };
}

const json = (value: unknown): Canned => ({ body: JSON.stringify(value) });
const remove = { action: "remove", field: "tags", item: "Textbook" } as const;

/** What the adapter makes of `answer` to a remove. */
const outcomeOf = async (answer: Canned) =>
  (await writesAnswered(answer)).writes.changeCategoryItem("test-library", remove);

describe("items over HTTP", () => {
  it("sends one POST of the arguments in the command's order, and answers how many Books changed", async () => {
    const { replay, writes } = await writesAnswered(json({ result: [true, 4] }));
    const rename = { action: "rename", field: "#shelf", item: "Desk", newName: "Office", query: "id:7" } as const;

    expect(await writes.changeCategoryItem("My Books", rename)).toEqual({ ok: true, value: 4 });
    expect(replay.requests.map((r) => [r.method, r.target, r.contentType, new TextDecoder().decode(r.body)])).toEqual([
      [
        "POST",
        "/cdb/cmd/items/0?library_id=My%20Books",
        "application/json",
        '["rename","#shelf",["Desk"],"Office","id:7"]',
      ],
    ]);
  });

  it("sends an empty new name for a remove, and null for no search", async () => {
    const { replay, writes } = await writesAnswered(json({ result: [true, 0] }));

    expect(await writes.changeCategoryItem("test-library", remove)).toEqual({ ok: true, value: 0 });
    expect(replay.requests.map((r) => new TextDecoder().decode(r.body))).toEqual([
      '["remove","tags",["Textbook"],"",null]',
    ]);
  });

  it("is server_error, not retryable, with Calibre's own message when the command refuses or fails", async () => {
    const refusal = "No item named Textbook found in the field tags";

    expect(await outcomeOf(json({ result: [false, refusal] }))).toMatchObject({
      ok: false,
      error: { code: "server_error", retryable: false, status: 200, reason: refusal },
    });
    expect(await outcomeOf(json({ err: " database is locked ", tb: "Traceback" }))).toMatchObject({
      error: { code: "server_error", retryable: false, status: 200, reason: "database is locked" },
    });
  });

  it("is calibre_too_old, naming 9.18, on a Calibre without the command", async () => {
    expect(await outcomeOf({ status: 404, body: "No module named: items" })).toMatchObject({
      error: { code: "calibre_too_old", retryable: false, needed: "9.18" },
    });
  });

  it.each<[string, Canned]>([
    [
      "a 404 for another version of the command",
      { status: 404, body: "The module items is not available in version: 0." },
    ],
    ["a 404 for a Library it does not serve", { status: 404, body: "No library with id: nolib" }],
    ["a 400", { status: 400, body: "No module named: items" }],
    ["an answer that is no JSON", { body: "<html>" }],
    ["JSON without a result", json({})],
    ["JSON that is no object", json([true, 4])],
    ["a result of another shape", json({ result: [true, "4"] })],
    ["a refusal without a message", json({ result: [false, 4] })],
    ["JSON null", json(null)],
    ["a JSON string", json("err")],
    ["an exception without a message", json({ err: 1 })],
    ["a result that is no list", json({ result: 4 })],
    ["a result that is neither done nor refused", json({ result: ["no", "reason"] })],
    ["a 201", { status: 201, body: '{"result": [true, 4]}' }],
  ])("is bad_response for %s", async (_title, answer) => {
    expect(await outcomeOf(answer)).toMatchObject({
      error: { code: "bad_response", retryable: false, status: answer.status ?? 200 },
    });
  });

  it("is write_unconfirmed, sent once, when the connection drops after the request or Calibre answers 5xx", async () => {
    const dropped = await writesAnswered({ drop: true });

    expect(await dropped.writes.changeCategoryItem("test-library", remove)).toMatchObject({
      error: { code: "write_unconfirmed" },
    });
    expect(dropped.replay.requests).toHaveLength(1);
    expect(await outcomeOf({ status: 500, body: "" })).toMatchObject({
      error: { code: "write_unconfirmed", status: 500 },
    });
  });
});

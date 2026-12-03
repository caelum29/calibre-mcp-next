// Calibre's `/cdb/cmd` route (#291): what is sent for a command, and what each answer Calibre 9.19 can
// give means on the read and on the write transport. The replies are hand-made from `cdb_run` in
// srv/cdb.py (v9.19.0); the command is invented, so nothing here leans on a real command's facts.
import { afterEach, describe, expect, it } from "vitest";
import { cdbRequest, readCdbAnswer, type CdbCommand } from "../../../src/adapters/content-server/cdb-command.js";
import { NO_RETRY_LOG } from "../../../src/adapters/content-server/content-server.js";
import { realClock } from "../../../src/adapters/content-server/http/clock.js";
import { createTransport } from "../../../src/adapters/content-server/http/transport.js";
import { startReplayServer, type Canned, type ReplayServer } from "../../fakes/replay-server.js";

const started: ReplayServer[] = [];
afterEach(async () => {
  await Promise.all(started.splice(0).map((s) => s.close()));
});

const SHELVES: CdbCommand = { name: "shelves", version: 3, since: "10.2" };

type Port = "read" | "write";

/** Sends the command through the transport's `port` to a server that answers `canned`, and reads the answer. */
async function run(port: Port, canned: Canned) {
  const replay = await startReplayServer({ intercept: () => canned });
  started.push(replay);
  const transport = createTransport(
    { serverUrl: replay.url, requestTimeoutMs: 1000, maxRetries: 0, retryBaseDelayMs: 1, totalDeadlineMs: 5000 },
    NO_RETRY_LOG,
    realClock,
  );
  const request = cdbRequest("My Books", SHELVES, ["list", ["Desk"], null, 7]);
  const outcome = port === "read" ? await transport.read(request) : await transport.write(request, 1000);
  const result = outcome.ok ? readCdbAnswer(transport.url, SHELVES, outcome.value) : outcome;
  return { replay, result };
}

const json = (value: unknown): Canned => ({ body: JSON.stringify(value) });

describe("a /cdb/cmd request", () => {
  it("is a POST to the command's name and version, the Library encoded, the arguments a JSON list in order", async () => {
    const { replay } = await run("read", json({ result: [true, null] }));

    expect(replay.requests.map((r) => [r.method, r.target, r.contentType, new TextDecoder().decode(r.body)])).toEqual([
      ["POST", "/cdb/cmd/shelves/3?library_id=My%20Books", "application/json", '["list",["Desk"],null,7]'],
    ]);
  });
});

describe.each<Port>(["read", "write"])("a /cdb/cmd answer through the %s transport", (port) => {
  it.each<[string, unknown]>([
    ["an object", { Desk: [1, 2] }],
    ["null", null],
    ["false", false],
  ])("hands back the value of a command that ran, unchecked: %s", async (_title, value) => {
    const { result } = await run(port, json({ result: [true, value] }));

    expect(result).toEqual({ ok: true, value: { done: true, value } });
  });

  it("hands back Calibre's message when the command refuses, for the caller to map", async () => {
    const { result } = await run(port, json({ result: [false, " No shelf named Desk "] }));

    expect(result).toEqual({ ok: true, value: { done: false, message: "No shelf named Desk" } });
  });

  it("is server_error, not retryable, with the first 300 characters of an exception and no traceback", async () => {
    const { replay, result } = await run(port, json({ err: ` ${"x".repeat(400)}`, tb: "Traceback" }));

    expect(result).toEqual({
      ok: false,
      error: { code: "server_error", retryable: false, url: replay.url, status: 200, reason: "x".repeat(300) },
    });
  });

  it("is calibre_too_old, naming the command's first version, on a Calibre without the command", async () => {
    const { replay, result } = await run(port, { status: 404, body: "No module named: shelves" });

    expect(result).toEqual({
      ok: false,
      error: { code: "calibre_too_old", retryable: false, url: replay.url, needed: "10.2" },
    });
  });

  it.each([
    "Anonymous users are not allowed to make changes",
    "Cannot use the command-line db interface with a user who has per library restrictions",
  ])("is write_access_denied with Calibre's reason for a 403: %s", async (reason) => {
    const { replay, result } = await run(port, { status: 403, body: ` ${reason}\n` });

    expect(result).toEqual({
      ok: false,
      error: { code: "write_access_denied", retryable: false, url: replay.url, reason },
    });
  });

  it("is login_refused, not write_access_denied, for the 403 of a banned address", async () => {
    const { result } = await run(port, { status: 403, body: "Too many login attempts" });

    expect(result).toMatchObject({ ok: false, error: { code: "login_refused", banned: true } });
  });

  it.each<[string, Canned]>([
    [
      "a 404 for another version of the command",
      { status: 404, body: "The module shelves is not available in version: 3." },
    ],
    ["a 404 for a Library it does not serve", { status: 404, body: "No library with id: My Books" }],
    ["a 400", { status: 400, body: "args are not valid encoded data" }],
    ["a 201 that carries a result", { status: 201, body: '{"result": [true, 4]}' }],
    ["a body that is no JSON", { body: "<html>" }],
    ["JSON null", json(null)],
    ["a JSON string", json("err")],
    ["a JSON list", json([true, 4])],
    ["an object without a result", json({})],
    ["a result that is no list", json({ result: 4 })],
    ["a result that says neither true nor false", json({ result: ["no", "reason"] })],
    ["a result without a value", json({ result: [true] })],
    ["a refusal whose message is no string", json({ result: [false, 4] })],
    ["an exception whose message is no string", json({ err: 1, tb: "Traceback" })],
  ])("is bad_response with the status for %s", async (_title, canned) => {
    const { replay, result } = await run(port, canned);

    expect(result).toEqual({
      ok: false,
      error: { code: "bad_response", retryable: false, url: replay.url, status: canned.status ?? 200 },
    });
  });
});

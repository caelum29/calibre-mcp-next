// `pnpm test-library:call` (#510): argument parsing, a call on its own server that cleans up its
// copy even when the call fails, and a call on a running server that refuses anything but the Test
// library. A fake spawner and a fake MCP connection stand in for calibre-server and the child server.
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parseCallArgs, runCall, type CallOptions } from "../../../scripts/lib/test-library/call.mjs";
import type { ServerTools } from "../../../scripts/lib/tool-eval/server-tools.mjs";
import type { ServerSpawner } from "../../fakes/write-session.js";

describe("parseCallArgs", () => {
  it("reads the tool, key=value as a string and key:=json as a JSON value", () => {
    expect(parseCallArgs(["calibre_find_books", "query=dune", "limit:=5", 'tags:=["a","b"]'])).toEqual({
      tool: "calibre_find_books",
      args: { query: "dune", limit: 5, tags: ["a", "b"] },
      url: undefined,
    });
  });

  it("keeps a value that looks like JSON a string when it uses =", () => {
    expect(parseCallArgs(["t", "limit=5", "q=a=b"])).toEqual({
      tool: "t",
      args: { limit: "5", q: "a=b" },
      url: undefined,
    });
  });

  it("takes --url from anywhere in the line", () => {
    expect(parseCallArgs(["--url", "http://127.0.0.1:9", "t", "a=1"])).toEqual({
      tool: "t",
      args: { a: "1" },
      url: "http://127.0.0.1:9",
    });
  });

  it.each([
    [[], "tool"],
    [["t", "novalue"], "novalue"],
    [["t", "limit:=not json"], "limit"],
    [["t", "--url"], "--url"],
  ])("is an error for %j, naming %s", (argv, mentions) => {
    const parsed = parseCallArgs(argv);
    expect("error" in parsed && parsed.error).toContain(mentions);
  });
});

let root: string;
let source: string;
let tmpRoot: string;
let http: Server | undefined;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "test-library-call-"));
  source = join(root, "assets", "test-library");
  tmpRoot = join(root, "tmp");
  mkdirSync(source, { recursive: true });
  mkdirSync(tmpRoot);
  writeFileSync(join(source, "metadata.db"), "the db");
});
afterEach(() => {
  http?.close();
  http = undefined;
  rmSync(root, { recursive: true, force: true });
});

const spawner: ServerSpawner = { start: () => Promise.resolve({ stop: () => Promise.resolve() }) };

/** A connection whose tool answers `text`, or throws. */
function fakeConnect(behaviour: { text?: string; isError?: boolean; throws?: Error } = {}) {
  const connected: string[] = [];
  const called: unknown[] = [];
  const connect = (url: string): Promise<ServerTools> => {
    connected.push(url);
    return Promise.resolve({
      catalog: [
        { name: "calibre_find_books", inputSchema: { type: "object" } },
        { name: "calibre_status", inputSchema: { type: "object" } },
      ],
      alwaysLoaded: new Set(),
      runner: {
        call: (recorded) => {
          called.push(recorded);
          if (behaviour.throws) return Promise.reject(behaviour.throws);
          return Promise.resolve({ text: behaviour.text ?? "3 Books", isError: behaviour.isError === true });
        },
      },
      close: () => Promise.resolve(),
    });
  };
  return { connect, connected, called };
}

function options(argv: string[], connect: CallOptions["connect"], env: CallOptions["env"] = {}) {
  const out = { printed: [] as string[], logged: [] as string[] };
  const opts: CallOptions = {
    argv,
    env,
    source,
    tmpRoot,
    spawner,
    connect,
    print: (t) => out.printed.push(t),
    log: (l) => out.logged.push(l),
  };
  return { opts, out };
}

describe("call without --url", () => {
  it("starts its own server, prints the result text and leaves no copy", async () => {
    const { connect, connected, called } = fakeConnect({ text: "found 3" });
    const { opts, out } = options(["calibre_find_books", "query=dune"], connect);
    expect(await runCall(opts)).toBe(0);
    expect(out.printed).toEqual(["found 3"]);
    expect(connected[0]).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    expect(called).toEqual([{ tool: "calibre_find_books", arguments: { query: "dune" } }]);
    expect(readdirSync(tmpRoot)).toEqual([]);
  });

  it("ignores CALIBRE_MCP_SERVER_URL, so it never reaches a server it did not start", async () => {
    const { connect, connected } = fakeConnect();
    const { opts } = options(["calibre_status"], connect, { CALIBRE_MCP_SERVER_URL: "http://localhost:8080" });
    await runCall(opts);
    expect(connected[0]).not.toContain("8080");
  });

  it("exits 1 on a tool error, 1 and lists the tool names for an unknown tool, and still leaves no copy", async () => {
    const failing = options(["calibre_find_books"], fakeConnect({ text: "bad", isError: true }).connect);
    expect(await runCall(failing.opts)).toBe(1);
    expect(failing.out.printed).toEqual(["bad"]);

    const unknown = options(["calibre_nope"], fakeConnect().connect);
    expect(await runCall(unknown.opts)).toBe(1);
    expect(unknown.out.logged.join("\n")).toContain("calibre_find_books");
    expect(unknown.out.logged.join("\n")).toContain("calibre_status");

    const throwing = options(["calibre_find_books"], fakeConnect({ throws: new Error("transport closed") }).connect);
    expect(await runCall(throwing.opts)).toBe(1);
    expect(throwing.out.logged.join("\n")).toContain("transport closed");
    expect(readdirSync(tmpRoot)).toEqual([]);
  });

  it("exits 1 on a malformed line without starting anything", async () => {
    const { connect, connected } = fakeConnect();
    const { opts, out } = options(["calibre_find_books", "novalue"], connect);
    expect(await runCall(opts)).toBe(1);
    expect(connected).toEqual([]);
    expect(out.logged.join("\n")).toContain("novalue");
  });
});

/** A local HTTP server that answers /ajax/library-info with these library ids. */
async function serveLibraries(ids: string[]): Promise<string> {
  http = createServer((_request, response) => {
    response.setHeader("content-type", "application/json");
    response.end(
      JSON.stringify({ library_map: Object.fromEntries(ids.map((id) => [id, id])), default_library: ids[0] }),
    );
  });
  const listening = http;
  await new Promise<void>((resolve) => {
    listening.listen(0, "127.0.0.1", resolve);
  });
  const address = listening.address();
  return `http://127.0.0.1:${typeof address === "object" && address !== null ? address.port : 0}`;
}

describe("call with --url", () => {
  it("calls the running server it names, which serves only the test-library", async () => {
    const url = await serveLibraries(["test-library"]);
    const { connect, connected } = fakeConnect({ text: "ok" });
    const { opts, out } = options(["--url", url, "calibre_status"], connect);
    expect(await runCall(opts)).toBe(0);
    expect(connected).toEqual([url]);
    expect(out.printed).toEqual(["ok"]);
  });

  it("takes the URL from CALIBRE_MCP_SERVER_URL when --url is absent", async () => {
    const url = await serveLibraries(["test-library"]);
    const { connect, connected } = fakeConnect();
    const { opts } = options(["calibre_status"], connect, { CALIBRE_MCP_SERVER_URL: url });
    expect(await runCall(opts)).toBe(0);
    expect(connected).toEqual([url]);
  });

  it("refuses a server that serves another library and names what it serves", async () => {
    const url = await serveLibraries(["Programming_Books", "Novels"]);
    const { connect, connected } = fakeConnect();
    const { opts, out } = options(["--url", url, "calibre_status"], connect);
    expect(await runCall(opts)).toBe(1);
    expect(connected).toEqual([]);
    expect(out.logged.join("\n")).toContain("Programming_Books");
    expect(out.logged.join("\n")).toContain("Novels");
  });
});

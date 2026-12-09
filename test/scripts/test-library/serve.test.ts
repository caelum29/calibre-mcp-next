// `pnpm test-library:serve` (#510): a Content Server on a fresh copy of the Test library, on a free
// loopback port, that can only be started on 127.0.0.1 and never moves to another address. A fake
// spawner stands in for calibre-server (CI has no Calibre); the copy and its clean-up are real.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { freePort, runServe, withTestLibraryServer } from "../../../scripts/lib/test-library/serve.mjs";
import { WRITE_SERVER_FLAGS } from "../../fakes/record-targets.js";
import { serverArgs, type ServerSpawner } from "../../fakes/write-session.js";

const NO_FALLBACK = "--disable-fallback-to-detected-interface";
const NO_BONJOUR = "--disable-use-bonjour";

let root: string;
let source: string;
let tmpRoot: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "test-library-serve-"));
  source = join(root, "assets", "test-library");
  tmpRoot = join(root, "tmp");
  mkdirSync(source, { recursive: true });
  mkdirSync(tmpRoot);
  writeFileSync(join(source, "metadata.db"), "the db");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

/** A spawner that records its start arguments, and fails to start when told to. */
function fakeSpawner(failure?: Error) {
  const calls = { args: [] as string[][], bases: [] as string[], stops: 0 };
  const spawner: ServerSpawner = {
    start: (args, base) => {
      calls.args.push([...args]);
      calls.bases.push(base);
      if (failure) return Promise.reject(failure);
      return Promise.resolve({
        stop: () => {
          calls.stops += 1;
          return Promise.resolve();
        },
      });
    },
  };
  return { spawner, calls };
}

const copies = () => readdirSync(tmpRoot);

describe("the server's arguments", () => {
  it("listen on loopback, never fall back to another address, and end with the Library", () => {
    const args = serverArgs({ port: 41_234, library: "/tmp/x/test-library", flags: WRITE_SERVER_FLAGS["local-write"] });
    expect(args.slice(0, 4)).toEqual(["--port", "41234", "--listen-on", "127.0.0.1"]);
    expect(args).toEqual(expect.arrayContaining([NO_FALLBACK, NO_BONJOUR, "--enable-local-write"]));
    expect(args.at(-1)).toBe("/tmp/x/test-library");
  });

  it.each(Object.entries(WRITE_SERVER_FLAGS))(
    "carry both flags for the %s server, which the recorder starts too",
    (_name, flags) => {
      expect(flags).toEqual(expect.arrayContaining([NO_FALLBACK, NO_BONJOUR]));
      const args = serverArgs({ port: 1, library: "/l", flags });
      expect(args.filter((arg) => arg === "--listen-on")).toHaveLength(1);
      expect(args[args.indexOf("--listen-on") + 1]).toBe("127.0.0.1");
    },
  );
});

describe("freePort", () => {
  it("hands out a port other than the one a listener holds", async () => {
    const held = createServer();
    await new Promise<void>((resolve) => {
      held.listen(0, "127.0.0.1", resolve);
    });
    try {
      const address = held.address();
      const heldPort = typeof address === "object" && address !== null ? address.port : -1;
      const port = await freePort();
      expect(port).toBeGreaterThan(0);
      expect(port).not.toBe(heldPort);
    } finally {
      held.close();
    }
  });
});

describe("withTestLibraryServer", () => {
  it("serves a copy on the port it picked, and deletes the copy afterwards", async () => {
    const { spawner, calls } = fakeSpawner();
    const base = await withTestLibraryServer({ source, tmpRoot, spawner }, (url) => Promise.resolve(url));
    const port = Number(calls.args[0]?.[1]);
    expect(base).toBe(`http://127.0.0.1:${port}`);
    expect(calls.bases[0]).toBe(base);
    expect(calls.stops).toBe(1);
    expect(copies()).toEqual([]);
  });
});

describe("runServe", () => {
  it("prints the URL once, keeps the copy while serving, and deletes it when stopped", async () => {
    const { spawner, calls } = fakeSpawner();
    const printed: string[] = [];
    const logged: string[] = [];
    const stop = new AbortController();
    const stopped = new Promise<void>((resolve) => {
      stop.signal.addEventListener("abort", () => resolve());
    });
    const running = runServe({
      source,
      tmpRoot,
      spawner,
      print: (l) => printed.push(l),
      log: (l) => logged.push(l),
      stopped,
    });
    await waitUntil(() => printed.length === 1);
    const library = calls.args[0]?.at(-1) ?? "";
    expect(printed).toEqual([calls.bases[0]]);
    expect(existsSync(join(library, "metadata.db"))).toBe(true);
    expect(calls.stops).toBe(0);
    stop.abort();
    expect(await running).toBe(0);
    expect(calls.stops).toBe(1);
    expect(copies()).toEqual([]);
    expect(printed).toHaveLength(1);
  });

  it("exits 1 and deletes the copy when the server dies while serving", async () => {
    const died = new AbortController();
    const exited = new Promise<void>((resolve) => {
      died.signal.addEventListener("abort", () => resolve());
    });
    const spawner: ServerSpawner = { start: () => Promise.resolve({ stop: () => Promise.resolve(), exited }) };
    const logged: string[] = [];
    const running = runServe({
      source,
      tmpRoot,
      spawner,
      print: () => undefined,
      log: (l) => logged.push(l),
      stopped: new Promise<void>(() => {}),
    });
    await waitUntil(() => logged.length > 0);
    died.abort();
    expect(await running).toBe(1);
    expect(logged.join("\n")).toContain("exited while serving");
    expect(copies()).toEqual([]);
  });

  it("exits 1 with a message and no leftover copy when the server does not start", async () => {
    const { spawner } = fakeSpawner(new Error("address already in use"));
    const printed: string[] = [];
    const logged: string[] = [];
    const code = await runServe({
      source,
      tmpRoot,
      spawner,
      print: (l) => printed.push(l),
      log: (l) => logged.push(l),
      stopped: new Promise<void>(() => {}),
    });
    expect(code).toBe(1);
    expect(printed).toEqual([]);
    expect(logged.join("\n")).toContain("address already in use");
    expect(copies()).toEqual([]);
  });
});

/** Polls until `done` holds, so a test need not guess how long the copy takes. */
async function waitUntil(done: () => boolean): Promise<void> {
  for (let i = 0; i < 400 && !done(); i += 1) await sleep(10);
  expect(done()).toBe(true);
}

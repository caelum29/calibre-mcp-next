// End to end (#150): the spawned server, with a slow stand-in ebook-convert first on its PATH and a
// conversion in flight, exits within seconds when the client closes stdin or sends SIGTERM, and no
// converter process of that run is left alive.
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startReplayServer, type ReplayServer } from "../fakes/replay-server.js";
import { allGone, killStartedConverters, slowConverter } from "../fakes/slow-converter.js";

const ROOT = join(import.meta.dirname, "..", "..");
const TMP = mkdtempSync(join(tmpdir(), "cmcp-e2e-shutdown-"));
let calibre: ReplayServer;
beforeAll(async () => {
  // the Format download is not recorded: any bytes do, the stand-in reads none of them
  calibre = await startReplayServer({
    intercept: (target) => (target.startsWith("/get/") ? { body: "PK" } : undefined),
  });
});
afterAll(async () => {
  killStartedConverters();
  await calibre.close();
  rmSync(TMP, { recursive: true, force: true });
});

describe.skipIf(process.platform === "win32")("stdio process with a conversion in flight", () => {
  it.each([
    { how: "the client closes stdin", stop: (child: ReturnType<typeof spawn>) => child.stdin?.end() },
    { how: "the client sends SIGTERM", stop: (child: ReturnType<typeof spawn>) => child.kill("SIGTERM") },
  ])("exits and leaves no converter alive when $how", { timeout: 60_000 }, async ({ how, stop }) => {
    const bin = join(TMP, how.replaceAll(" ", "-"));
    const ebookConvert = slowConverter(bin, "ebook-convert");
    const env = {
      ...process.env,
      PATH: `${bin}${delimiter}${process.env["PATH"] ?? ""}`,
      CALIBRE_MCP_SERVER_URL: calibre.url,
      CALIBRE_MCP_DATA_DIR: join(bin, "data"),
    };
    const child = spawn(process.execPath, ["--import", "tsx", join(ROOT, "src", "main.ts")], {
      cwd: ROOT,
      env,
      stdio: ["pipe", "ignore", "ignore"],
    });
    // resolves with how long the server took to exit after `stop`, or Infinity past 20 s
    let stopped = 0;
    const exitedAfter = new Promise<number>((resolve) => {
      child.once("exit", () => resolve(Date.now() - stopped));
      setTimeout(() => resolve(Number.POSITIVE_INFINITY), 20_000).unref();
    });
    const send = (msg: object): boolean => child.stdin.write(`${JSON.stringify(msg)}\n`);
    send({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "raw", version: "0" } },
    });
    send({ jsonrpc: "2.0", method: "notifications/initialized" });
    send({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name: "calibre_read_book", arguments: { book_id: 8 } },
    });
    try {
      const pids = await ebookConvert.started(30_000);
      stopped = Date.now();
      stop(child);
      expect(await exitedAfter).toBeLessThan(5000);
      expect(await allGone([pids.converter, pids.worker])).toBe(true);
    } finally {
      // a server that failed to exit must not outlive the test
      child.kill("SIGKILL");
    }
  });
});

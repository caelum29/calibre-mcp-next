// #69: a Server log file sink that cannot write (read-only Data directory) costs one stderr warning
// and never fails a tool call.
import { chmodSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { connectStdio, type Connected } from "../helpers.js";

const open: Connected[] = [];
const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
  for (const d of dirs.splice(0)) {
    chmodSync(d, 0o700);
    rmSync(d, { recursive: true, force: true });
  }
});

describe("an unwritable log directory", () => {
  it("gives one stderr warning and the tool calls still succeed", async () => {
    const logDir = mkdtempSync(path.join(tmpdir(), "cmcp-ro-"));
    dirs.push(logDir);
    chmodSync(logDir, 0o500);
    const stderr: string[] = [];
    const connected = await connectStdio({ pin: "2026-07-28" }, [], { logWriter: (l) => void stderr.push(l), logDir });
    open.push(connected);
    const first = await connected.client.callTool({ name: "calibre_status", arguments: {} });
    const second = await connected.client.callTool({ name: "calibre_status", arguments: {} });
    expect([first, second].map((r) => r.isError === true)).toEqual([false, false]);
    expect(stderr.filter((l) => l.includes("log file sink disabled"))).toHaveLength(1);
  });
});

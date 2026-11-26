// End to end: spawn the real entry (src/main.ts via tsx) and talk to it over a real pipe.
import { spawn } from "node:child_process";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "..", "..");
const SERVER = { command: process.execPath, args: ["--import", "tsx", join(ROOT, "src", "main.ts")], cwd: ROOT };

describe("stdio process", () => {
  it.each([
    { mode: "auto" as const, protocol: "2026-07-28" },
    { mode: "legacy" as const, protocol: "2025-11-25" },
  ])("serves a $mode client", { timeout: 30_000 }, async ({ mode, protocol }) => {
    const client = new Client({ name: "e2e", version: "0" }, { versionNegotiation: { mode } });
    await client.connect(new StdioClientTransport({ ...SERVER, stderr: "ignore" }));
    try {
      expect(client.getNegotiatedProtocolVersion()).toBe(protocol);
      const result = await client.callTool({ name: "calibre_status", arguments: {} });
      // Nothing listens on the default Content Server port in CI: still a normal result.
      expect(result.isError).toBeFalsy();
      expect(result.structuredContent).toMatchObject({ server: { name: "calibre-mcp-next" } });
    } finally {
      await client.close();
    }
  });

  // The v2 client silently skips non-JSON stdout lines, so a stray write would not fail the
  // test above. Read the raw pipe instead: every stdout line must be a JSON-RPC message.
  it("writes nothing but JSON-RPC to stdout", { timeout: 30_000 }, async () => {
    const child = spawn(SERVER.command, SERVER.args, { cwd: ROOT, stdio: ["pipe", "pipe", "ignore"] });
    let stdout = "";
    child.stdout.setEncoding("utf8");
    const answered = new Promise<void>((resolve) => {
      child.stdout.on("data", (chunk: string) => {
        stdout += chunk;
        if (stdout.includes('"id":2')) resolve();
      });
    });
    const send = (msg: object): boolean => child.stdin.write(`${JSON.stringify(msg)}\n`);
    send({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "raw", version: "0" } },
    });
    send({ jsonrpc: "2.0", method: "notifications/initialized" });
    send({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "calibre_status", arguments: {} } });
    await answered;
    child.kill();
    const lines = stdout.split("\n").filter((l) => l.length > 0);
    expect(lines.length).toBeGreaterThanOrEqual(2);
    for (const line of lines) expect(JSON.parse(line)).toMatchObject({ jsonrpc: "2.0" });
  });
});

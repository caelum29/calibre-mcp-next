// End to end: spawn the real entry (src/main.ts via tsx) and talk to it over a real pipe.
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { afterAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { TEST_TIMEOUT_ENV, e2eTestTimeout } from "../../scripts/lib/test-timeout.mjs";

const ROOT = join(import.meta.dirname, "..", "..");
const PREFIX = "[calibre-mcp] ";
// z.record keeps the keys in the order they were written.
const LINE = z.record(z.string(), z.json());
const SERVER = { command: process.execPath, args: ["--import", "tsx", join(ROOT, "src", "main.ts")], cwd: ROOT };
// Every spawned server gets a temp Data directory: no test writes into the real home (#69).
const DATA_DIR = mkdtempSync(join(tmpdir(), "cmcp-e2e-"));
const ENV = { ...process.env, CALIBRE_MCP_DATA_DIR: DATA_DIR };
// 30 s, or longer when CALIBRE_MCP_TEST_TIMEOUT_MS asks for it under load (#281).
const E2E_OPTIONS = { timeout: e2eTestTimeout(process.env[TEST_TIMEOUT_ENV]) };
afterAll(() => rmSync(DATA_DIR, { recursive: true, force: true }));

describe("stdio process", () => {
  it.each([
    { mode: "auto" as const, protocol: "2026-07-28" },
    { mode: "legacy" as const, protocol: "2025-11-25" },
  ])("serves a $mode client", E2E_OPTIONS, async ({ mode, protocol }) => {
    const client = new Client({ name: "e2e", version: "0" }, { versionNegotiation: { mode } });
    await client.connect(new StdioClientTransport({ ...SERVER, env: ENV, stderr: "ignore" }));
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
  it("writes nothing but JSON-RPC to stdout", E2E_OPTIONS, async () => {
    const child = spawn(SERVER.command, SERVER.args, { cwd: ROOT, env: ENV, stdio: ["pipe", "pipe", "ignore"] });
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

  // ADR-0020: Nest's own startup lines and main.ts's line are Server log records on stderr.
  it("writes Server log records to stderr, Nest's own lines included", E2E_OPTIONS, async () => {
    const env = { ...ENV, CALIBRE_MCP_LOG_LEVEL: "info" };
    const child = spawn(SERVER.command, SERVER.args, { cwd: ROOT, env, stdio: ["pipe", "ignore", "pipe"] });
    let stderr = "";
    child.stderr.setEncoding("utf8");
    await new Promise<void>((resolve) => {
      child.stderr.on("data", (chunk: string) => {
        stderr += chunk;
        if (stderr.includes("listening on stdio")) resolve();
      });
    });
    child.kill();
    const ours = stderr.split("\n").filter((l) => l.startsWith(PREFIX));
    const records = ours.map((l) => LINE.parse(JSON.parse(l.slice(PREFIX.length))));
    expect(records.every((r) => Object.keys(r).join(" ").startsWith("ts lvl msg pid"))).toBe(true);
    expect(records.map((r) => r["meta"])).toContainEqual({ context: "InstanceLoader" });
    expect(records.map((r) => r["msg"])).toContainEqual(expect.stringMatching(/^listening on stdio/));
  });

  it("writes the daily log file and its README into CALIBRE_MCP_DATA_DIR/logs", E2E_OPTIONS, async () => {
    const dataDir = mkdtempSync(join(tmpdir(), "cmcp-e2e-log-"));
    try {
      const child = spawn(SERVER.command, SERVER.args, {
        cwd: ROOT,
        env: { ...process.env, CALIBRE_MCP_DATA_DIR: dataDir },
        stdio: ["pipe", "ignore", "pipe"],
      });
      child.stderr.setEncoding("utf8");
      await new Promise<void>((resolve) => {
        child.stderr.on("data", (chunk: string) => {
          if (chunk.includes("listening on stdio")) resolve();
        });
      });
      const exited = new Promise<void>((resolve) => {
        child.once("exit", () => resolve());
      });
      child.kill();
      await exited;
      const logs = join(dataDir, "logs");
      expect(existsSync(join(logs, "README.md"))).toBe(true);
      expect(readdirSync(logs).filter((f) => /^calibre-mcp-\d{4}-\d{2}-\d{2}\.jsonl$/.test(f))).toHaveLength(1);
    } finally {
      rmSync(dataDir, { recursive: true, force: true });
    }
  });
});

// Spike (claude -p research): an MCP stdio proxy in front of this server that plays the eval runner's
// ToolRunner role for `claude -p`. It lists the server's tools unchanged (_meta included, so
// `anthropic/alwaysLoad` and app-only visibility reach Claude Code), forwards read calls, refuses
// every other call with the runner's own refusal text, and appends each call to a JSONL log.
//
//   TOOL_EVAL_CALL_LOG=calls.jsonl CALIBRE_MCP_SERVER_URL=http://127.0.0.1:8099 \
//   node --import tsx spike/claude-p/write-gate-proxy.mts
import { appendFileSync } from "node:fs";
import { join } from "node:path";
import { Server } from "@modelcontextprotocol/server";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { connectServer } from "../../scripts/lib/tool-eval/server-tools.mjs";

const REPO_ROOT = join(import.meta.dirname, "..", "..");
const serverUrl = process.env["CALIBRE_MCP_SERVER_URL"] ?? "";
const callLog = process.env["TOOL_EVAL_CALL_LOG"] ?? "";

const upstream = await connectServer(REPO_ROOT, serverUrl);
// the same rule as run.mts: only tools with readOnlyHint true ever reach the server
const reads = new Set(upstream.catalog.filter((t) => t.annotations?.readOnlyHint === true).map((t) => t.name));

const log = (entry: object) => {
  if (callLog !== "") appendFileSync(callLog, `${JSON.stringify({ at: Date.now(), ...entry })}\n`);
};

const server = new Server({ name: "calibre", version: "0" }, { capabilities: { tools: {} } });
server.setRequestHandler("tools/list", () => ({ tools: upstream.catalog }) as never);
server.setRequestHandler("tools/call", async (request) => {
  const { name, arguments: args = {} } = request.params;
  if (!reads.has(name)) {
    log({ tool: name, arguments: args, refused: true });
    const text = `The eval does not run ${name}: only read-only tools run here.`;
    return { content: [{ type: "text", text }], isError: true };
  }
  log({ tool: name, arguments: args, refused: false });
  const outcome = await upstream.runner.call({ tool: name, arguments: args as never });
  return { content: [{ type: "text", text: outcome.text }], isError: outcome.isError };
});

await server.connect(new StdioServerTransport());
process.stdin.on("close", () => void upstream.close());

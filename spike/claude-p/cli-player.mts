// Spike (claude -p research): plays one eval case through the Claude Code CLI in headless mode on the
// subscription, and rebuilds the runner's per-case trace (calls, tool searches, tokens) from its
// stream-json output. Claude Code owns the agent loop here, so this sits one level above the
// SelectionModel port: it plays a whole case, as run.mts's playCase does.
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CatalogTool, EvalCase, JsonObject } from "../../scripts/lib/tool-eval/case.mjs";
import type { Mode, ToolSearch, Usage } from "../../scripts/lib/tool-eval/run.mjs";
import type { RecordedCall } from "../../scripts/lib/tool-eval/score.mjs";

/** The same neutral host prompt as anthropic-model.mts. */
const SYSTEM = "You are a helpful assistant. Use a tool when the request needs one; answer directly when it does not.";
const SERVER = "calibre";
const PREFIX = `mcp__${SERVER}__`;
const REPO_ROOT = join(import.meta.dirname, "..", "..");

/** How a write call is kept from Calibre: the proxy answers it, or Claude Code's permission check denies it. */
export type Refusal = "proxy" | "permission";

export interface CliOptions {
  model: string;
  serverUrl: string;
  refusal: Refusal;
  catalog: readonly CatalogTool[];
  /** Optional ANTHROPIC_BASE_URL of a request tap, to see what Claude Code sends. */
  tap?: string | undefined;
}

/** A played case: what the runner's playCase returns, plus what only the CLI reports. */
export interface CliPlayed {
  calls: RecordedCall[];
  searches: ToolSearch[];
  usage: Usage;
  /** Calls the proxy saw: the ground truth of what reached the server or was refused there. */
  proxyCalls: (RecordedCall & { refused: boolean })[];
  permissionDenials: string[];
  models: string[];
  costUsd: number;
  numTurns: number;
  stopReason: string;
  wallMs: number;
  initMs: number;
  thinkingTokens: number;
}

interface StreamEvent {
  type: string;
  subtype?: string;
  message?: { model?: string; content?: Block[] | string };
  [key: string]: unknown;
}
interface Block {
  type: string;
  id?: string;
  name?: string;
  input?: JsonObject;
  tool_use_id?: string;
  content?: unknown;
}

/** The claude -p arguments for one case: isolation flags, the mode's tool set, the write rule. */
function argsFor(evalCase: EvalCase, mode: Mode, options: CliOptions, mcpConfig: string): string[] {
  const cap = capOf(evalCase);
  const reads = options.catalog.filter((t) => t.annotations?.readOnlyHint === true).map((t) => PREFIX + t.name);
  const allowed = options.refusal === "proxy" ? [`mcp__${SERVER}`] : reads;
  return [
    "-p",
    "--model",
    options.model,
    "--output-format",
    "stream-json",
    "--verbose",
    "--system-prompt",
    SYSTEM,
    // all: no built-in tool, so no ToolSearch and every MCP tool loaded; deferred: ToolSearch only
    "--tools",
    mode === "all" ? "" : "ToolSearch",
    "--mcp-config",
    mcpConfig,
    "--strict-mcp-config",
    "--setting-sources",
    "",
    "--disable-slash-commands",
    "--no-session-persistence",
    "--permission-mode",
    "dontAsk",
    "--allowedTools",
    [...allowed, "ToolSearch"].join(","),
    // a tool search is a turn here, not a server tool inside one: leave room for a few
    "--max-turns",
    // a safety net only: the player stops the case at its cap (playCaseCli)
    String(cap * 2 + 2),
    evalCase.request,
  ];
}

/** A clean environment, as from a plain terminal: nothing from the desktop app or this session leaks in. */
function cleanEnv(tap: string | undefined): NodeJS.ProcessEnv {
  const keep = ["HOME", "USER", "LOGNAME", "PATH", "SHELL", "TMPDIR"];
  const env: NodeJS.ProcessEnv = { LANG: "en_US.UTF-8", TERM: "xterm-256color" };
  for (const name of keep) if (process.env[name] !== undefined) env[name] = process.env[name];
  if (tap !== undefined) env["ANTHROPIC_BASE_URL"] = tap;
  return env;
}

/** The text of a tool_result, flattened, to find the tool names a ToolSearch returned. */
const flatten = (content: unknown): string => (typeof content === "string" ? content : JSON.stringify(content ?? ""));

/** Rebuilds the trace from the stream-json events. */
export function traceOf(events: readonly StreamEvent[]) {
  const calls: RecordedCall[] = [];
  const searches: (ToolSearch & { id: string })[] = [];
  const models = new Set<string>();
  const seen = new Set<string>();
  for (const event of events) {
    const blocks = Array.isArray(event.message?.content) ? event.message.content : [];
    if (event.type === "assistant" && event.message?.model) models.add(event.message.model);
    for (const block of blocks) {
      if (event.type === "assistant" && block.type === "tool_use" && block.id && !seen.has(block.id)) {
        seen.add(block.id);
        if (block.name === "ToolSearch") {
          const query = String(block.input?.["query"] ?? "");
          searches.push({ id: block.id, query, tools: [], callsBefore: calls.length });
        } else if (block.name?.startsWith(PREFIX)) {
          calls.push({ tool: block.name.slice(PREFIX.length), arguments: block.input ?? {} });
        }
      }
      if (event.type === "user" && block.type === "tool_result") {
        const search = searches.find((s) => s.id === block.tool_use_id);
        if (search) search.tools = [...new Set(flatten(block.content).match(/(?<=mcp__calibre__)\w+/g) ?? [])];
      }
    }
  }
  return { calls, searches: searches.map(({ id: _, ...s }) => s), models: [...models] };
}

/** The runner's cap: one call past the budget is enough to fail it. */
const capOf = (evalCase: EvalCase) => (evalCase.expect.budget ?? evalCase.expect.chain.length + 1) + 1;

/** Usage summed over the model responses in the stream, the last report of each message id. */
function usageOfMessages(events: readonly StreamEvent[]): Usage & { thinking: number } {
  const last = new Map<string, StreamEvent>();
  for (const e of events) {
    const id = (e.message as { id?: string } | undefined)?.id;
    if (e.type === "assistant" && id) last.set(id, { type: "result", usage: (e.message as { usage?: unknown }).usage });
  }
  const sum = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, thinking: 0 };
  for (const e of last.values()) {
    const u = usageOf(e);
    for (const k of Object.keys(sum) as (keyof typeof sum)[]) sum[k] += u[k];
  }
  return sum;
}

function usageOf(result: StreamEvent | undefined): Usage & { thinking: number } {
  const u = (result?.["usage"] ?? {}) as Record<string, number | Record<string, number>>;
  const n = (key: string) => (typeof u[key] === "number" ? u[key] : 0);
  const details = (u["output_tokens_details"] ?? {}) as Record<string, number>;
  return {
    inputTokens: n("input_tokens"),
    outputTokens: n("output_tokens"),
    cacheReadTokens: n("cache_read_input_tokens"),
    cacheWriteTokens: n("cache_creation_input_tokens"),
    thinking: details["thinking_tokens"] ?? 0,
  };
}

/** Plays one case in one mode through `claude -p` and returns its trace. */
export async function playCaseCli(evalCase: EvalCase, mode: Mode, options: CliOptions): Promise<CliPlayed> {
  const dir = mkdtempSync(join(tmpdir(), "claude-p-eval-"));
  const callLog = join(dir, "calls.jsonl");
  writeFileSync(callLog, "");
  const proxy = `cd '${REPO_ROOT}' && exec node --import tsx spike/claude-p/write-gate-proxy.mts`;
  const mcpConfig = join(dir, "mcp.json");
  const env = {
    CALIBRE_MCP_SERVER_URL: options.serverUrl,
    TOOL_EVAL_CALL_LOG: callLog,
    PATH: process.env["PATH"] ?? "",
  };
  writeFileSync(
    mcpConfig,
    JSON.stringify({ mcpServers: { [SERVER]: { type: "stdio", command: "/bin/sh", args: ["-c", proxy], env } } }),
  );
  // an empty cwd: no CLAUDE.md, no project settings, no git status
  const cwd = mkdtempSync(join(tmpdir(), "claude-p-cwd-"));
  const started = Date.now();
  let initMs = 0;
  let cappedAt = 0;
  const cap = capOf(evalCase);
  const events: StreamEvent[] = [];
  await new Promise<void>((resolve, reject) => {
    const child = spawn("claude", argsFor(evalCase, mode, options, mcpConfig), {
      cwd,
      env: cleanEnv(options.tap),
      stdio: ["ignore", "pipe", "pipe"],
    });
    let buffer = "";
    child.stdout.on("data", (chunk: Buffer) => {
      buffer += chunk.toString();
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines.filter((l) => l.trim() !== "")) {
        const event = JSON.parse(line) as StreamEvent;
        if (event.type === "system" && event.subtype === "init") initMs = Date.now() - started;
        events.push(event);
        // the runner stops once a case reaches its cap; Claude Code's --max-turns counts model
        // responses, not calls, so the loop is stopped from outside, as the runner would
        if (!cappedAt && traceOf(events).calls.length >= cap) {
          cappedAt = Date.now() - started;
          child.kill("SIGTERM");
        }
      }
    });
    child.stderr.on("data", () => {});
    child.on("error", reject);
    child.on("close", () => resolve());
  });
  writeFileSync(join(dir, "stream.jsonl"), events.map((e) => JSON.stringify(e)).join("\n"));
  const result = events.find((e) => e.type === "result");
  // a capped run has no result event: sum the usage each model response carries
  const { thinking, ...usage } = result ? usageOf(result) : usageOfMessages(events);
  const trace = traceOf(events);
  const proxyCalls = readFileSync(callLog, "utf8")
    .split("\n")
    .filter((l) => l !== "")
    .map((l) => JSON.parse(l) as RecordedCall & { refused: boolean });
  const denials = (result?.["permission_denials"] ?? []) as { tool_name: string }[];
  return {
    ...trace,
    usage,
    proxyCalls,
    permissionDenials: denials.map((d) => d.tool_name),
    costUsd: Number(result?.["total_cost_usd"] ?? 0),
    numTurns: Number(result?.["num_turns"] ?? 0),
    stopReason: cappedAt ? `stopped at cap ${cap}` : String(result?.subtype ?? "no result"),
    wallMs: Date.now() - started,
    initMs,
    thinkingTokens: thinking,
    ...{ traceDir: dir },
  };
}

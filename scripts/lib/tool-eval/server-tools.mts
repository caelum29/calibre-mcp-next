// The live tools of the tool-selection eval (#25): this server, started from src/ over stdio with the
// Write gate on (so write tools are listed and a wrong pick can be seen), and pointed at a Content
// Server that serves only the Test library. The runner sends it read calls only (run.mts). A second
// server with the gate off serves the cases that ask for it (#36).
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { getDefaultEnvironment, StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { asJson, type CatalogTool } from "./case.mjs";
import { isObject } from "./case-shape.mjs";
import type { ToolOutcome, ToolRunner } from "./run.mjs";
import type { RecordedCall } from "./score.mjs";

/** The only Library the eval may run against (docs/test-library.md). */
export const TEST_LIBRARY = "test-library";

// Script calls must stay out of the user's Server log (#891). One folder, so the key that signs a
// Preview's confirmation outlives a run; found from this file, so a --server-ref worktree, which is
// deleted after the run, never holds it.
const DATA_DIR = join(import.meta.dirname, "../../..", "reports", "data-dir");

/** The connected server: its tools, the ones a client always loads, a runner, and a way to stop it. */
export interface ServerTools {
  /** Every listed tool, the Widget-only ones too; `modelVisible` narrows it to what a model sees. */
  catalog: CatalogTool[];
  alwaysLoaded: ReadonlySet<string>;
  runner: ToolRunner;
  /** The server's `instructions`, when it sends any. */
  instructions?: string | undefined;
  close(): Promise<void>;
}

/** Whether a host shows `tool` to the model: its `_meta.ui.visibility` names "model", or is unset. */
function shownToModel(tool: CatalogTool): boolean {
  const ui: unknown = tool._meta !== undefined && "ui" in tool._meta ? tool._meta.ui : undefined;
  if (typeof ui !== "object" || ui === null || !("visibility" in ui)) return true;
  // MCP Apps' default is ["model", "app"]; a set list must name the model
  return Array.isArray(ui.visibility) && ui.visibility.includes("model");
}

/** The tools an MCP Apps host shows the model; the Widget-only ones stay callable by hand. */
export function modelVisible<T extends CatalogTool>(tools: readonly T[]): T[] {
  return tools.filter(shownToModel);
}

/** Whether `serverUrl` serves exactly the Test library, and what it serves when not. */
export async function servesOnlyTestLibrary(
  serverUrl: string,
): Promise<{ ok: true } | { ok: false; serves: string[] }> {
  const info = asJson(await (await fetch(new URL("/ajax/library-info", serverUrl))).json());
  const map = typeof info === "object" && info !== null && !Array.isArray(info) ? info["library_map"] : undefined;
  const ids = typeof map === "object" && map !== null && !Array.isArray(map) ? Object.keys(map) : [];
  return ids.length === 1 && ids[0] === TEST_LIBRARY ? { ok: true } : { ok: false, serves: ids };
}

/** The text a client like Claude Desktop shows the model: every text block of the result. */
function textOf(content: readonly { type: string; text?: string | undefined }[]): string {
  return content.flatMap((block) => (block.type === "text" && block.text !== undefined ? [block.text] : [])).join("\n");
}

/** Starts the server from `repoRoot` against `serverUrl`, with the Write gate on, and lists its tools. */
export function connectServer(repoRoot: string, serverUrl: string): Promise<ServerTools> {
  return connectServerWith(repoRoot, serverUrl, { CALIBRE_MCP_ENABLE_WRITE: "1" });
}

/** The environment a script starts this repo's server with; `extra` wins over the Data directory and the defaults, not over `serverUrl`. */
export function serverEnvironment(serverUrl: string, extra: Readonly<Record<string, string>>): Record<string, string> {
  // only what the server needs: no API key or other secret reaches it
  return { ...getDefaultEnvironment(), CALIBRE_MCP_DATA_DIR: DATA_DIR, ...extra, CALIBRE_MCP_SERVER_URL: serverUrl };
}

/** An MCP client of this repo's server, started from `repoRoot` against `serverUrl` with `extra` as the extra environment (see `serverEnvironment`). */
export async function connectClient(
  repoRoot: string,
  serverUrl: string,
  extra: Readonly<Record<string, string>>,
): Promise<Client> {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ["--import", "tsx", "src/main.ts"],
    cwd: repoRoot,
    env: serverEnvironment(serverUrl, extra),
    stderr: "ignore",
  });
  const client = new Client({ name: "calibre-mcp-tool-eval", version: "0" });
  await client.connect(transport);
  return client;
}

/** As `connectServer`, with `extra` as the extra environment (`pnpm test-library:call`, and the eval's server with the gate off). */
export async function connectServerWith(
  repoRoot: string,
  serverUrl: string,
  extra: Readonly<Record<string, string>>,
): Promise<ServerTools> {
  const client = await connectClient(repoRoot, serverUrl, extra);
  const { tools } = await client.listTools();
  const alwaysLoaded = new Set(
    tools.flatMap((tool) => (tool._meta?.["anthropic/alwaysLoad"] === true ? [tool.name] : [])),
  );
  const runner: ToolRunner = {
    async call(recorded: RecordedCall): Promise<ToolOutcome> {
      const result = await client.callTool({ name: recorded.tool, arguments: recorded.arguments });
      const content = Array.isArray(result.content) ? result.content : [];
      const structured = asJson(result.structuredContent ?? null);
      return { text: textOf(content), isError: result.isError === true, ...(isObject(structured) && { structured }) };
    },
  };
  return { catalog: tools, alwaysLoaded, runner, instructions: client.getInstructions(), close: () => client.close() };
}

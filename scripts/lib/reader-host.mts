// The stand-in MCP Apps host of the Reader view (#761): answers its messages for `pnpm reader:draw` and the
// view tests (#780). No browser, Playwright or server imports.

import type { JsonObject } from "./tool-eval/case.mjs";

/** The host's color theme. */
export type Theme = "light" | "dark";

/** A message of the view: a request has an id, a notification none. */
export interface ViewMessage {
  jsonrpc: string;
  id?: number | string;
  method?: string;
  params?: {
    name?: string;
    arguments?: JsonObject;
    mode?: string;
    height?: number;
    width?: number;
    content?: object[];
  };
}

/** A message to the view. */
export interface HostMessage {
  jsonrpc: "2.0";
  id?: number | string;
  method?: string;
  params?: object;
  result?: object;
  error?: { code: number; message: string };
}

/** A tool result as the server gives it. */
export interface HostedResult {
  content: readonly object[];
  structuredContent?: unknown;
  isError?: boolean | undefined;
}

/** What the stand-in host needs: the result the view opens on, the server and the way to the view. */
export interface ReaderHostOptions {
  result: HostedResult;
  callTool: (name: string, args: JsonObject) => Promise<object>;
  post: (message: HostMessage) => void | Promise<void>;
  /** Drops `structuredContent` from the tool-result notification, as Claude Desktop does. */
  strip?: boolean;
  theme?: Theme;
  /** Answers `ui/initialize` as its host context, in place of the theme and display modes. */
  hostContext?: object;
}

/** The host of one Reader view. */
export interface ReaderHost {
  receive(message: ViewMessage): Promise<void>;
  /** The mode the view was last granted. */
  readonly displayMode: string;
  /** The height the view last reported. */
  readonly height: number | undefined;
  /** The methods of the requests answered with "Method not found". */
  readonly refused: readonly string[];
  /** Tool calls not answered yet. */
  readonly pending: number;
}

// the MCP Apps protocol version the views speak (src/tools/widgets/views/)
const APPS_PROTOCOL = "2026-01-26";
const DISPLAY_MODES = ["inline", "fullscreen"];
const METHOD_NOT_FOUND = -32_601;
const INTERNAL_ERROR = -32_603;

/** A stand-in host for one view. */
export function readerHost(options: ReaderHostOptions): ReaderHost {
  const { result, callTool, post, strip = false, theme = "light", hostContext } = options;
  const refused: string[] = [];
  let displayMode = "inline";
  let height: number | undefined;
  let pending = 0;
  const reply = async (id: number | string, answer: Pick<HostMessage, "result" | "error">) =>
    post({ jsonrpc: "2.0", id, ...answer });

  async function notified({ method, params }: ViewMessage): Promise<void> {
    if (method === "ui/notifications/size-changed") height = params?.height;
    if (method !== "ui/notifications/initialized") return;
    // Claude Desktop hands a view the result without its structuredContent (calibre-mcp #21)
    const { structuredContent: _dropped, ...textOnly } = result;
    await post({ jsonrpc: "2.0", method: "ui/notifications/tool-result", params: strip ? textOnly : result });
  }

  async function forward(id: number | string, params: ViewMessage["params"]): Promise<void> {
    pending += 1;
    try {
      // no list of app-only tools: whatever the view calls goes to the server
      const answer = await callTool(params?.name ?? "", params?.arguments ?? {}).then(
        (value) => ({ result: value }),
        (error: unknown) => ({
          error: { code: INTERNAL_ERROR, message: error instanceof Error ? error.message : String(error) },
        }),
      );
      await reply(id, answer);
    } finally {
      pending -= 1;
    }
  }

  async function requested(id: number | string, { method = "", params }: ViewMessage): Promise<void> {
    if (method === "tools/call") return forward(id, params);
    if (method === "ui/initialize") {
      const context = hostContext ?? { theme, displayMode, availableDisplayModes: DISPLAY_MODES };
      const hostInfo = { name: "calibre-reader-draw", version: "0" };
      const greeting = { protocolVersion: APPS_PROTOCOL, hostInfo, hostCapabilities: {}, hostContext: context };
      return reply(id, { result: greeting });
    }
    // the Reader state: the host takes it, no model reads it here
    if (method === "ui/update-model-context") return reply(id, { result: {} });
    if (method === "ui/request-display-mode") {
      displayMode = params?.mode ?? displayMode;
      return reply(id, { result: { mode: displayMode } });
    }
    refused.push(method);
    return reply(id, { error: { code: METHOD_NOT_FOUND, message: `Method not found: ${method}` } });
  }

  return {
    async receive(message) {
      // the view's answers to the host have no method
      if (message.method === undefined) return;
      await (message.id === undefined ? notified(message) : requested(message.id, message));
    },
    get displayMode() {
      return displayMode;
    },
    get height() {
      return height;
    },
    get refused() {
      return refused;
    },
    get pending() {
      return pending;
    },
  };
}

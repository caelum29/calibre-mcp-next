// The stand-in MCP Apps host of `pnpm reader:draw` (#761): answers the Reader view's messages. No browser,
// Playwright or server imports, so the view tests can use it too.

import type { JsonObject } from "./tool-eval/case.mjs";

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
  structuredContent?: object | undefined;
  isError?: boolean | undefined;
}

/** What the stand-in host needs: the result the view opens on, the server and the way to the view. */
export interface ReaderHostOptions {
  result: HostedResult;
  callTool(name: string, args: JsonObject): Promise<object>;
  post(message: HostMessage): void | Promise<void>;
  /** Drops `structuredContent` from the tool-result notification, as Claude Desktop does. */
  strip?: boolean;
  theme?: "light" | "dark";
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

/** A stand-in host for one view. */
export function readerHost(options: ReaderHostOptions): ReaderHost {
  throw new Error(`not implemented: a host on ${options.result.content.length} blocks`);
}

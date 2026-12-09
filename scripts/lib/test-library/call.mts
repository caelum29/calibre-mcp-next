// `pnpm test-library:call <tool> [key=value | key:=json]... [--url <url>]`: one tool call of this
// repo's server against the Test library, through our own MCP client (docs/test-library.md).
import type { JsonObject } from "../tool-eval/case.mjs";
import type { ServerTools } from "../tool-eval/server-tools.mjs";
import type { TestLibraryServerOptions } from "./serve.mjs";

/** The parsed command line, or why it is malformed. */
export type CallArgs = { tool: string; args: JsonObject; url: string | undefined } | { error: string };

/** `key=value` is a string, `key:=json` a JSON value; `--url <url>` names a running server. */
export function parseCallArgs(argv: readonly string[]): CallArgs {
  throw new Error(`not implemented: parseCallArgs ${argv.join(" ")}`);
}

/** What `call` needs besides the command line. */
export interface CallOptions extends TestLibraryServerOptions {
  argv: readonly string[];
  env: Readonly<Record<string, string | undefined>>;
  /** Starts this repo's server against `url` and lists its tools. */
  connect(url: string): Promise<ServerTools>;
  /** The text of the result, for stdout. */
  print(text: string): void;
  log(line: string): void;
}

/** Makes the call; resolves the exit code: 0 done, 1 a tool error, a bad command line or a refused server. */
export function runCall(options: CallOptions): Promise<number> {
  throw new Error(`not implemented: runCall ${options.argv.join(" ")}`);
}

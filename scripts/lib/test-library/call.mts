// `pnpm test-library:call <tool> [key=value | key:=json]... [--url <url>]`: one tool call of this
// repo's server against the Test library, through our own MCP client (docs/test-library.md).
import { asJson, type JsonObject, type JsonValue } from "../tool-eval/case.mjs";
import { servesOnlyTestLibrary, TEST_LIBRARY, type ServerTools } from "../tool-eval/server-tools.mjs";
import { type TestLibraryServerOptions, withTestLibraryServer } from "./serve.mjs";

/** The parsed command line, or why it is malformed. */
export type CallArgs = { tool: string; args: JsonObject; url: string | undefined } | { error: string };

/** `key=value` is a string, `key:=json` a JSON value; `--url <url>` names a running server. */
export function parseCallArgs(argv: readonly string[]): CallArgs {
  const args: JsonObject = {};
  let tool: string | undefined;
  let url: string | undefined;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] ?? "";
    if (arg === "--url") {
      url = argv[(i += 1)];
      if (url === undefined) return { error: "--url needs a value" };
    } else if (tool === undefined) {
      tool = arg;
    } else {
      const parsed = parseArgument(arg);
      if ("error" in parsed) return parsed;
      args[parsed.key] = parsed.value;
    }
  }
  return tool === undefined
    ? { error: "name the tool to call: test-library:call <tool> [key=value]..." }
    : { tool, args, url };
}

/** One `key=value` or `key:=json` argument. */
function parseArgument(arg: string): { key: string; value: JsonValue } | { error: string } {
  const json = /^([^=:]+):=(.*)$/s.exec(arg);
  if (json) {
    try {
      return { key: json[1] ?? "", value: asJson(JSON.parse(json[2] ?? "")) };
    } catch {
      return { error: `${json[1]}:= needs a JSON value, got ${json[2]}` };
    }
  }
  const text = /^([^=:]+)=(.*)$/s.exec(arg);
  return text ? { key: text[1] ?? "", value: text[2] ?? "" } : { error: `${arg} is neither key=value nor key:=json` };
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
export async function runCall(options: CallOptions): Promise<number> {
  const parsed = parseCallArgs(options.argv);
  if ("error" in parsed) {
    options.log(`test-library:call: ${parsed.error}`);
    return 1;
  }
  try {
    // an explicit URL (or the environment's) goes to that running server; otherwise a server of its own
    const url = parsed.url ?? options.env["CALIBRE_MCP_SERVER_URL"];
    if (url === undefined) return await withTestLibraryServer(options, (base) => callOn(options, parsed, base));
    const checked = await servesOnlyTestLibrary(url);
    if (!checked.ok) {
      options.log(
        `test-library:call: ${url} serves ${JSON.stringify(checked.serves)}, not only "${TEST_LIBRARY}": refusing to call it`,
      );
      return 1;
    }
    return await callOn(options, parsed, url);
  } catch (error) {
    options.log(`test-library:call failed: ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }
}

/** Connects to this repo's server on `url`, makes the call and prints what a client would show. */
async function callOn(options: CallOptions, call: { tool: string; args: JsonObject }, url: string): Promise<number> {
  const server = await options.connect(url);
  try {
    const names = server.catalog.map((tool) => tool.name);
    if (!names.includes(call.tool)) {
      options.log(`test-library:call: no tool ${call.tool}; the server lists ${names.join(", ")}`);
      return 1;
    }
    const outcome = await server.runner.call({ tool: call.tool, arguments: call.args });
    options.print(outcome.text);
    return outcome.isError ? 1 : 0;
  } finally {
    await server.close();
  }
}

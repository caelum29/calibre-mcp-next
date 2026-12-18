import { PassThrough } from "node:stream";
import { Client, type ClientCapabilities } from "@modelcontextprotocol/client";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import type { Provider } from "@nestjs/common";
import type { ServerExtension } from "@modelcontextprotocol/server";
import { McpStdioServer } from "@nestjs/mcp";
import { Test } from "@nestjs/testing";
import { createJsonlLog, type JsonlLog } from "../src/adapters/log/jsonl-log.js";
import { AppModule, tappedStdio } from "../src/app.module.js";
import {
  CONTENT_SERVER,
  CONTENT_SERVER_WRITES,
  type ContentServer,
  type ContentServerWrites,
} from "../src/app/ports/content-server.js";
import { CONVERTER_LOOKUP } from "../src/app/ports/converters.js";
import { SERVER_LOG, type ServerLog } from "../src/app/ports/log.js";
import { createDataDir } from "../src/adapters/storage/data-dir.js";
import type { LoadedRuntime } from "../src/load-runtime.js";
import {
  BOOK_VIEWER,
  CLOCK,
  RUNTIME_INFO,
  SETTINGS,
  SIGNER,
  type RuntimeInfo,
  type Settings,
} from "../src/app/ports/runtime.js";
import { MCP_EXTENSIONS } from "../src/tools/extensions/registry.js";
import { TOOLSETS } from "../src/domain/kernel/toolset.js";
import { FakeContentServer } from "./fakes/fake-content-server.js";
import { FakeBookViewer } from "./fakes/fake-book-viewer.js";
import { FakeConverterLookup } from "./fakes/fake-converter-lookup.js";
import { FakeSigner } from "./fakes/fake-signer.js";

export const fakeRuntime: RuntimeInfo = {
  serverName: () => "calibre-mcp-next",
  serverVersion: () => "1.2.3",
};

export const fakeSettings: Settings = {
  serverUrl: "http://localhost:8080",
  writeEnabled: false,
  requestTimeoutMs: 1000,
  maxRetries: 0,
  retryBaseDelayMs: 1,
  totalDeadlineMs: 5000,
  addRoots: [],
  toolsets: TOOLSETS,
};

/** Ports a test replaces; anything not given is a fake, never the real adapter (no network in tests). */
export interface PortOverrides {
  server?: ContentServer;
  /** The write port; `server` when that is a FakeContentServer, so a read sees the writes. */
  writes?: ContentServerWrites;
  /** Also picks the modules: the Write module joins only with `writeEnabled` (ADR-0009). */
  settings?: Settings;
  /** Any other provider, by DI token: the read-only check swaps write ports for recorders. */
  providerOverrides?: { token: symbol; value: object }[];
  /** Receives every Server log line (Nest's and the tool call lines), written at debug. */
  logWriter?: (line: string) => void;
  /** The Server log's clock; LOG_NOW unless given. */
  logNow?: () => Date;
  /** A directory for the Server log's daily file; no file sink unless given. */
  logDir?: string;
  /** Build the Content Server over the connection's ServerLog, as the composition root does; wins over `server`. */
  serverWith?: (log: ServerLog) => ContentServer;
  /** Wrap the pipes in the wire tap exactly as main.ts wraps stdin and stdout (#72). */
  tap?: boolean;
  /** What the test client declares (`elicitation` for the human's Confirmation, ADR-0003); none unless given. */
  clientCapabilities?: ClientCapabilities;
  /** The MCP extensions every server instance is set up with (ADR-0038); the production list unless given. */
  extensions?: ServerExtension[];
}

/** The wall clock every connection's use-cases read: a Confirmation expires against it. */
export const CLOCK_NOW = Date.parse("2026-11-30T12:00:00.000Z");

/** A Content Server that is the write port too, as FakeContentServer is. */
const isWritePort = (server: ContentServer): server is ContentServer & ContentServerWrites => "setFields" in server;

/** The fixed clock and home of the Server log a test reads through `logWriter`. */
export const LOG_NOW = new Date("2026-11-26T16:09:45.000Z");
export const LOG_HOME = "/Users/reader";

function testLog(
  write: (line: string) => void,
  now: () => Date = () => LOG_NOW,
  logDir?: string,
): JsonlLog & ServerLog {
  const deps = { write, now, pid: 4242, home: LOG_HOME, logLevel: "debug" };
  return createJsonlLog(logDir === undefined ? deps : { ...deps, logDir });
}

/**
 * What AppModule and CalibreCoreModule are built from, with no environment read behind the caller:
 * the temp Data directory of test/setup, no converters, a silent log and the fake Signer.
 * The one exception to the first line is that directory's path, which test/setup puts in
 * CALIBRE_MCP_DATA_DIR.
 */
export function aLoadedRuntime(values: Partial<LoadedRuntime> = {}): LoadedRuntime {
  return {
    settings: fakeSettings,
    log: testLog(() => undefined),
    dataDir: createDataDir(process.env),
    converters: {},
    signer: new FakeSigner(),
    ...values,
  };
}

/** How the test client opens the connection: `legacy` = the 2025 `initialize` handshake. */
export type Mode = "legacy" | { pin: string };

export interface Connected {
  client: Client;
  close(): Promise<void>;
  /** Write raw bytes to the server's stdin, past the client: a frame no client would send. */
  writeRaw(text: string): void;
}

/**
 * The real AppModule (with the fake runtime and any extra providers) served by McpStdioServer
 * over a pair of in-memory pipes. The client side frames messages with the SDK's stdio transport
 * too, so the bytes on the pipes are exactly what a spawned process would see.
 */
export async function connectStdio(
  mode: Mode,
  extraProviders: Provider[] = [],
  ports: PortOverrides = {},
): Promise<Connected> {
  const settings = ports.settings ?? fakeSettings;
  // One adapter for Nest's lines and the ServerLog port, as in production; silent unless the test reads it.
  const log = testLog(ports.logWriter ?? (() => undefined), ports.logNow, ports.logDir);
  const server = ports.serverWith?.(log) ?? ports.server ?? new FakeContentServer();
  const writes = ports.writes ?? (isWritePort(server) ? server : new FakeContentServer());
  const defaults = Test.createTestingModule({
    imports: [AppModule.forRoot(aLoadedRuntime({ settings, log }))],
    providers: extraProviders,
  })
    .overrideProvider(SERVER_LOG)
    .useValue(log)
    .overrideProvider(RUNTIME_INFO)
    .useValue(fakeRuntime)
    .overrideProvider(SETTINGS)
    .useValue(settings)
    .overrideProvider(CONTENT_SERVER)
    .useValue(server)
    .overrideProvider(CONTENT_SERVER_WRITES)
    .useValue(writes)
    // Never the HMAC adapter: it would write a key into the real Data directory.
    .overrideProvider(SIGNER)
    .useValue(new FakeSigner())
    .overrideProvider(CLOCK)
    .useValue({ now: () => CLOCK_NOW })
    // Never the real launcher: it would open the Calibre viewer on the machine running the tests.
    .overrideProvider(BOOK_VIEWER)
    .useValue(new FakeBookViewer())
    // Never the real lookup: which converters are installed differs per machine.
    .overrideProvider(CONVERTER_LOOKUP)
    .useValue(new FakeConverterLookup());
  const withExtensions =
    ports.extensions === undefined ? defaults : defaults.overrideProvider(MCP_EXTENSIONS).useValue(ports.extensions);
  // After the defaults, so a test's own value wins: the read-only check swaps the write ports.
  const builder = (ports.providerOverrides ?? []).reduce(
    (b, { token, value }) => b.overrideProvider(token).useValue(value),
    withExtensions,
  );
  const moduleRef = await builder.setLogger(log).compile();
  await moduleRef.init();
  const toServer = new PassThrough();
  const toClient = new PassThrough();
  const pipes = { stdin: toServer, stdout: toClient };
  const served = moduleRef.get(McpStdioServer).listen(ports.tap === true ? tappedStdio(moduleRef, pipes) : pipes);
  const client = new Client(
    { name: "test", version: "0" },
    { versionNegotiation: { mode }, ...(ports.clientCapabilities && { capabilities: ports.clientCapabilities }) },
  );
  const close = async (): Promise<void> => {
    await client.close();
    toServer.end();
    await served;
    await moduleRef.close();
  };
  try {
    await client.connect(new StdioServerTransport(toClient, toServer));
  } catch (error) {
    // a connection the server refused (an extension's setup threw) still releases the module
    await close();
    throw error;
  }
  return {
    client,
    writeRaw: (text) => void toServer.write(text),
    close,
  };
}

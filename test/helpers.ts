import { PassThrough } from "node:stream";
import { Client } from "@modelcontextprotocol/client";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import type { Provider } from "@nestjs/common";
import { McpStdioServer } from "@nestjs/mcp";
import { Test } from "@nestjs/testing";
import { AppModule } from "../src/app.module.js";
import {
  CONTENT_SERVER,
  RUNTIME_INFO,
  SETTINGS,
  type ContentServer,
  type RuntimeInfo,
  type Settings,
} from "../src/app/ports.js";
import { FakeContentServer } from "./fakes/fake-content-server.js";

export const fakeRuntime: RuntimeInfo = {
  serverName: () => "calibre-mcp-next",
  serverVersion: () => "1.2.3",
  nodeVersion: () => "v24.0.0",
  uptimeMs: () => 41.6,
};

export const fakeSettings: Settings = {
  serverUrl: "http://localhost:8080",
  writeEnabled: false,
  requestTimeoutMs: 1000,
  maxRetries: 0,
  retryBaseDelayMs: 1,
  totalDeadlineMs: 5000,
};

/** Ports a test replaces; anything not given is a fake, never the real adapter (no network in tests). */
export interface PortOverrides {
  server?: ContentServer;
  settings?: Settings;
  /** Any other provider, by DI token: the read-only check swaps write ports for recorders. */
  providerOverrides?: { token: symbol; value: object }[];
}

/** How the test client opens the connection: `legacy` = the 2025 `initialize` handshake. */
export type Mode = "legacy" | { pin: string };

export interface Connected {
  client: Client;
  close(): Promise<void>;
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
  const builder = (ports.providerOverrides ?? []).reduce(
    (b, { token, value }) => b.overrideProvider(token).useValue(value),
    Test.createTestingModule({ imports: [AppModule], providers: extraProviders }),
  );
  const moduleRef = await builder
    .overrideProvider(RUNTIME_INFO)
    .useValue(fakeRuntime)
    .overrideProvider(SETTINGS)
    .useValue(ports.settings ?? fakeSettings)
    .overrideProvider(CONTENT_SERVER)
    .useValue(ports.server ?? new FakeContentServer())
    .setLogger({ log() {}, error() {}, warn() {} })
    .compile();
  await moduleRef.init();
  const toServer = new PassThrough();
  const toClient = new PassThrough();
  const served = moduleRef.get(McpStdioServer).listen({ stdin: toServer, stdout: toClient });
  const client = new Client({ name: "test", version: "0" }, { versionNegotiation: { mode } });
  await client.connect(new StdioServerTransport(toClient, toServer));
  return {
    client,
    close: async () => {
      await client.close();
      toServer.end();
      await served;
      await moduleRef.close();
    },
  };
}

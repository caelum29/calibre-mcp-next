#!/usr/bin/env node
// Process entry: serve MCP over stdio. serveStdio (not server.connect(new StdioServerTransport()),
// which stays on the 2025 wire) lets 2026-07-28 clients open modern connections, while
// `legacy: "serve"` keeps answering clients that still open with `initialize`.
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { createLogger } from "./logging.js";
import { createServerFactory } from "./server.js";

const log = createLogger();

process.on("uncaughtException", (err) => {
  log.error("uncaught exception, exiting", { err: err.stack ?? err.message });
  process.exit(1);
});

const handle = serveStdio(createServerFactory({ log }), {
  legacy: "serve",
  onerror: (err) => log.error("transport error", { err: err.message }),
});

const shutdown = (): void => {
  void handle.close().finally(() => process.exit(0));
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

log.info("listening on stdio", { node: process.version });

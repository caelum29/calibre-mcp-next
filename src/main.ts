#!/usr/bin/env node
// Process entry: a standalone Nest application context serving MCP over stdio. McpStdioServer
// runs the SDK's serveStdio, so 2026-07-28 clients open modern connections, and (per the
// `stdio.legacy` option in app.module.ts) clients that open with `initialize` are still served.
import { NestFactory } from "@nestjs/core";
import { McpStdioServer } from "@nestjs/mcp";
import { AppModule, tappedStdio } from "./app.module.js";
import { loadRuntime } from "./load-runtime.js";

// The one read of the environment (ADR-0019). The handler goes on as soon as the log exists, so a
// value the settings refuse is a Server log record too (ADR-0020).
const runtime = loadRuntime(process.env, (log) => {
  process.on("uncaughtException", (err) => {
    log.error("uncaught exception, exiting", err.stack, "Main");
    process.exit(1);
  });
});
// The same object SERVER_LOG is bound to, so Nest's startup lines are Server log records.
const logger = runtime.log;

const app = await NestFactory.createApplicationContext(AppModule.forRoot(runtime), { logger });
app.enableShutdownHooks();
logger.log(`listening on stdio (node ${process.version})`, "Main");
// The wire tap logs what the SDK refuses before or after Nest (#72); removed by #64.
await app.get(McpStdioServer).listen(tappedStdio(app, { stdin: process.stdin, stdout: process.stdout }));
await app.close();

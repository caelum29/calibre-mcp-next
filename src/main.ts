#!/usr/bin/env node
// Process entry: a standalone Nest application context serving MCP over stdio. McpStdioServer
// runs the SDK's serveStdio, so 2026-07-28 clients open modern connections, and (per the
// `stdio.legacy` option in app.module.ts) clients that open with `initialize` are still served.
import { NestFactory } from "@nestjs/core";
import { McpStdioServer } from "@nestjs/mcp";
import { AppModule } from "./app.module.js";
import { processLog } from "./adapters/jsonl-log.js";

// Installed before Nest starts, so its startup lines are Server log records too (ADR-0020).
const logger = processLog(process.env);

process.on("uncaughtException", (err) => {
  logger.error("uncaught exception, exiting", err.stack, "Main");
  process.exit(1);
});

const app = await NestFactory.createApplicationContext(AppModule, { logger });
app.enableShutdownHooks();
logger.log(`listening on stdio (node ${process.version})`, "Main");
await app.get(McpStdioServer).listen();
await app.close();

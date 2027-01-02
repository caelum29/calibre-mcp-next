#!/usr/bin/env node
// Process entry: a standalone Nest application context serving MCP over stdio. McpStdioServer
// runs the SDK's serveStdio, so 2026-07-28 clients open modern connections, and (per the
// `stdio.legacy` option in app.module.ts) clients that open with `initialize` are still served.
// With arguments it is the command line instead, and cli.ts takes them (ADR-0060).
import { NestFactory } from "@nestjs/core";
import { McpStdioServer } from "@nestjs/mcp";
import { AppModule } from "./app.module.js";
import { runCommandLine } from "./cli.js";
import { loadRuntime } from "./load-runtime.js";

const args = process.argv.slice(2);
// The one read of the environment (ADR-0019).
const env = process.env;
// a command with a models folder of its own writes nothing into the Data directory, not even a log (#991)
const logFile = args.length === 0 || !env["CALIBRE_MCP_MODELS_DIR"]?.trim();
// The handler goes on as soon as the log exists, so a value the settings refuse is a Server log
// record too (ADR-0020).
const runtime = loadRuntime(
  env,
  (log) => {
    process.on("uncaughtException", (err) => {
      log.error("uncaught exception, exiting", err.stack, "Main");
      process.exit(1);
    });
  },
  { logFile },
);

if (args.length === 0) {
  // The same object SERVER_LOG is bound to, so Nest's startup lines are Server log records.
  const logger = runtime.log;
  const app = await NestFactory.createApplicationContext(AppModule.forRoot(runtime), { logger });
  app.enableShutdownHooks();
  logger.log(`listening on stdio (node ${process.version})`, "Main");
  await app.get(McpStdioServer).listen({ stdin: process.stdin, stdout: process.stdout });
  await app.close();
} else {
  process.exitCode = await runCommandLine(args, runtime);
}

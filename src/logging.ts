// Logger. stdout carries the JSON-RPC stream on stdio, so every log line goes to stderr, one
// JSON object per line. Code logs through Nest's `new Logger(context)`; main.ts installs this one
// as the application logger. oxlint's no-console rule keeps stray console.log out of src/.
import type { LoggerService } from "@nestjs/common";
import { McpStdioLogger } from "@nestjs/mcp";

export function createLogger(): LoggerService {
  return new McpStdioLogger({ json: true, colors: false });
}

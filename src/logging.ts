// Logger. stdout carries the JSON-RPC stream on stdio, so every log line goes to stderr, one
// JSON object per line. Code logs through Nest's `new Logger(context)`; main.ts installs this one
// as the application logger. oxlint's no-console rule keeps stray console.log out of src/.
import type { LoggerService } from "@nestjs/common";
import { McpStdioLogger } from "@nestjs/mcp";

// TODO: add CALIBRE_MCP_LOG_LEVEL (debug|info|warn|error, default info) -> ConsoleLogger `logLevels`,
// plus a line in .env.example, before the Content Server adapter starts writing debug logs. The old
// calibre-mcp had it; its CALIBRE_MCP_WIDGET_DEBUG probe pane is not ported (widgets come later).
export function createLogger(): LoggerService {
  return new McpStdioLogger({ json: true, colors: false });
}

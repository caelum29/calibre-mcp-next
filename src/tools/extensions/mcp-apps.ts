// The MCP Apps extension (SEP-1865, ADR-0038): the server's side of `io.modelcontextprotocol/ui`, so a
// 2026-07-28 client finds it in server/discover and a 2025 one in initialize. Everything else MCP Apps
// needs, plain @Tool `_meta` and @Resource give (#24). The tools/list stays one list for every client.
import type { McpExtension } from "@nestjs/mcp";
import { WIDGET_MIME_TYPE } from "../kit/widgets.js";

/** The extension identifier MCP Apps negotiates under. */
export const MCP_APPS_ID = "io.modelcontextprotocol/ui";

/** Advertises the MCP Apps extension, with the one view MIME type this server serves. */
export const mcpAppsExtension: McpExtension = {
  id: MCP_APPS_ID,
  setup: ({ server }) => {
    server.server.registerCapabilities({ extensions: { [MCP_APPS_ID]: { mimeTypes: [WIDGET_MIME_TYPE] } } });
  },
};

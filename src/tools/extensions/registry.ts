// The MCP extensions every server instance is set up with (ADR-0038): the one folder of src/ that
// may import the MCP SDK. The root module hands this list to McpModule through MCP_EXTENSIONS.
import type { McpExtension } from "@nestjs/mcp";

/** DI token for the extensions McpModule sets up on every server instance; tests override it. */
export const MCP_EXTENSIONS = Symbol("McpExtensions");

/** The production extensions, set up in this order. None yet: Skills over MCP (#11) adds the first. */
export const mcpExtensions: McpExtension[] = [];

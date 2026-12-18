// The MCP extensions every server instance is set up with (ADR-0038): the one folder of src/ that
// may import the MCP SDK. The root module hands this list to McpModule through MCP_EXTENSIONS.
import type { ServerExtension } from "@modelcontextprotocol/server";
import { mcpAppsExtension } from "./mcp-apps.js";
import { skillsExtension } from "./skills.js";

/** DI token for the extensions McpModule sets up on every server instance; tests override it. */
export const MCP_EXTENSIONS = Symbol("McpExtensions");

/** The production extensions, set up in this order: MCP Apps for the Widgets (#24), Skills (#738). */
export const mcpExtensions: ServerExtension[] = [mcpAppsExtension, skillsExtension()];

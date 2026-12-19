// The MCP extensions every server instance is set up with (ADR-0038): the one folder of src/ that
// may import the MCP SDK. The root module hands this list to McpModule through MCP_EXTENSIONS.
import type { ServerExtension } from "@modelcontextprotocol/server";
import { mcpAppsExtension } from "./mcp-apps.js";
import { sdkRejectionsExtension, type RejectionPorts } from "./sdk-rejections.js";
import { skillsExtension } from "./skills.js";

/** DI token for the extensions McpModule sets up on every server instance; tests override it. */
export const MCP_EXTENSIONS = Symbol("McpExtensions");

// one for the process: it loads the skill catalog once
const skills = skillsExtension();

/**
 * The production extensions, set up in this order: MCP Apps for the Widgets (#24), Skills (#738), the
 * log of the SDK's rejections (#64), which reads the application through `ports`.
 */
export function mcpExtensions(ports: RejectionPorts): ServerExtension[] {
  return [mcpAppsExtension, skills, sdkRejectionsExtension(ports)];
}

// The Skills extension (SEP-2640): serves this repo's skills/ folder over MCP (#738, ADR-0013).
import type { ServerExtension } from "@modelcontextprotocol/server";

/** Serves the skills under `root` on every server instance it is set up on. */
export function skillsExtension(root: string): ServerExtension {
  throw new Error(`not implemented: skills from ${root}`);
}

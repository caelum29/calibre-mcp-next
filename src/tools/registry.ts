// Every tool the server exposes, in tools/list order. The order is fixed here so tools/list is
// deterministic across connections (MCP 2026-07-28 expects it).
import { pingTool } from "./ping.js";
import type { ToolDescriptor } from "./types.js";

export const allTools: readonly ToolDescriptor[] = [pingTool];

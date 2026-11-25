import type { RuntimeInfo } from "../src/app/ports.js";
import type { Logger } from "../src/logging.js";

export const fakeRuntime: RuntimeInfo = {
  serverName: () => "calibre-mcp-next",
  serverVersion: () => "1.2.3",
  nodeVersion: () => "v24.0.0",
  uptimeMs: () => 41.6,
};

export function memoryLogger(): Logger & { lines: string[] } {
  const lines: string[] = [];
  return {
    lines,
    info: (msg) => lines.push(`info ${msg}`),
    error: (msg) => lines.push(`error ${msg}`),
  };
}

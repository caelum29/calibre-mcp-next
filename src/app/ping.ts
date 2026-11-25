// Use-case: answer a liveness check. Domain + ports only — no MCP types, no adapters.
import type { PingReport } from "../domain/ping.js";
import type { ProtocolEra } from "../domain/protocol-era.js";
import type { RuntimeInfo } from "./ports.js";

export function ping(runtime: RuntimeInfo, protocolEra: ProtocolEra): PingReport {
  return {
    ok: true,
    server: runtime.serverName(),
    version: runtime.serverVersion(),
    protocolEra,
    node: runtime.nodeVersion(),
    uptimeMs: Math.round(runtime.uptimeMs()),
  };
}

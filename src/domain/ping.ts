// Ping report: the shape calibre ping answers with, and its plain-text rendering.
// Pure: no I/O, no clock, no process — the use-case in app/ping.ts gathers the facts.
import type { ProtocolEra } from "./protocol-era.js";

export interface PingReport {
  ok: true;
  server: string;
  version: string;
  protocolEra: ProtocolEra;
  node: string;
  uptimeMs: number;
}

/**
 * One line a model can read on its own. Clients may drop structuredContent, so every fact in
 * the report also appears in this text.
 */
export function formatPing(report: PingReport): string {
  return (
    `pong: ${report.server} ${report.version} is up ` +
    `(protocol era ${report.protocolEra}, node ${report.node}, uptime ${report.uptimeMs} ms).`
  );
}

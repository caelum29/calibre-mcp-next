// Ports: what use-cases need from the outside world, as interfaces. Adapters in src/adapters/
// implement them; the composition root (src/server.ts) wires one to the other.

/** Facts about the running server process. */
export interface RuntimeInfo {
  serverName(): string;
  serverVersion(): string;
  nodeVersion(): string;
  /** Milliseconds since the process started. */
  uptimeMs(): number;
}

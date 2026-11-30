// Ports of the runtime adapters (src/adapters/runtime/): facts about the process, the settings read
// from the environment, and fresh nonces. Tokens are plain symbols, so app/ stays free of the framework.
import type { ContentServerSettings } from "./content-server.js";

/** Facts about the running server process. */
export interface RuntimeInfo {
  serverName(): string;
  serverVersion(): string;
  nodeVersion(): string;
  /** Milliseconds since the process started. */
  uptimeMs(): number;
}

/** DI token for {@link RuntimeInfo}: inject with `@Inject(RUNTIME_INFO)`. */
export const RUNTIME_INFO = Symbol("RuntimeInfo");

/** Everything the server reads from its environment. */
export interface Settings extends ContentServerSettings {
  /** The Write gate (ADR-0009): write tools exist only when this is on. */
  writeEnabled: boolean;
  /** Absolute folders calibre_add_books may read files from (CALIBRE_MCP_ADD_ROOTS, #33). */
  addRoots: string[];
}

/** DI token for {@link Settings}. */
export const SETTINGS = Symbol("Settings");

/** Fresh random values the model cannot predict, such as the nonce of an Untrusted fence. */
export interface NonceSource {
  /** A new nonce: 8 or more lower-case hex digits (the adapter gives 8), different on every call. */
  nonce(): string;
}

/** DI token for {@link NonceSource}. */
export const NONCE_SOURCE = Symbol("NonceSource");

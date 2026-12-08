// Ports of the runtime adapters (src/adapters/runtime/): facts about the process, the settings read
// from the environment, and fresh nonces. Tokens are plain symbols, so app/ stays free of the framework.
import type { ConfirmationSigner } from "../../domain/write/confirmation.js";
import type { Result } from "../../domain/kernel/result.js";
import type { Toolset } from "../../domain/kernel/toolset.js";
import type { ContentServerSettings } from "./content-server.js";

/** Facts about the running server process. */
export interface RuntimeInfo {
  serverName(): string;
  serverVersion(): string;
}

/** DI token for {@link RuntimeInfo}: inject with `@Inject(RUNTIME_INFO)`. */
export const RUNTIME_INFO = Symbol("RuntimeInfo");

/** Everything the server reads from its environment. */
export interface Settings extends ContentServerSettings {
  /** The Write gate (ADR-0009): write tools exist only when this is on. */
  writeEnabled: boolean;
  /** Absolute folders calibre_add_books may read files from (CALIBRE_MCP_ADD_ROOTS, #33). */
  addRoots: string[];
  /**
   * The Toolsets whose tools are listed (CALIBRE_MCP_TOOLSETS, #178), in TOOLSETS order, `core`
   * always among them; every Toolset when the variable is unset or empty.
   */
  toolsets: readonly Toolset[];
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

/**
 * Signs and verifies the tokens this server hands out and gets back: the Confirmation of a Preview
 * now, Widget handles later (ADR-0019). The adapter is an HMAC whose key every server process on one
 * Data directory shares, so a token signed by one process verifies in another.
 */
export interface Signer extends ConfirmationSigner {
  /** The signature of `payload`: URL-safe text, the same for the same payload and key. */
  sign(payload: string): string;
  /** Whether `signature` is this key's signature of `payload`; false for anything else, never a throw. */
  verify(payload: string, signature: string): boolean;
}

/** DI token for {@link Signer}. */
export const SIGNER = Symbol("Signer");

/** The wall clock, for what expires: a Confirmation (#34). */
export interface Clock {
  /** Milliseconds since the Unix epoch. */
  now(): number;
}

/** DI token for {@link Clock}. */
export const CLOCK = Symbol("Clock");

/** The local Calibre viewer could not be launched: nothing handles calibre:// links on this computer. */
export interface ViewerUnavailable {
  code: "viewer_unavailable";
  reason: string;
}

/**
 * Opens a Book in the local Calibre viewer through its calibre:// link, which Calibre's installer
 * registers (#24, ported from calibre-mcp's calibre_open_book). Changes no Library.
 */
export interface BookViewer {
  /** Hands `url` (a calibre:// link) to the operating system; it opens the viewer. */
  open(url: string): Promise<Result<void, ViewerUnavailable>>;
}

/** DI token for {@link BookViewer}. */
export const BOOK_VIEWER = Symbol("BookViewer");

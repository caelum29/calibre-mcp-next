// Settings adapter: reads the server's configuration from environment variables. A bad value is a
// startup error (the process cannot do anything useful with it), not a failed tool result.
import { homedir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import type { Settings } from "../../app/ports/runtime.js";

const DEFAULT_URL = "http://localhost:8080";

/** Trimmed value, or undefined when unset or blank. */
function text(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

function isOn(value: string | undefined): boolean {
  return ["1", "true", "yes", "on"].includes(text(value)?.toLowerCase() ?? "");
}

// The URL is printed in calibre_status and every Content Server error: a login in it would leak (ADR-0007).
const LOGIN_IN_URL =
  "CALIBRE_MCP_SERVER_URL must not carry a login (user:password@host). Set CALIBRE_MCP_USERNAME and " +
  "CALIBRE_MCP_PASSWORD instead, and remove the login from the URL.";

function serverUrl(raw: string | undefined): string {
  const value = text(raw) ?? DEFAULT_URL;
  const url = URL.canParse(value) ? new URL(value) : undefined;
  if (url && (url.username !== "" || url.password !== "")) throw new Error(LOGIN_IN_URL);
  if (!url || !/^https?:$/.test(url.protocol)) {
    // An unparseable value with an `@` may hold a password: say what is wrong without showing it.
    throw new Error(
      value.includes("@")
        ? "CALIBRE_MCP_SERVER_URL must be an http:// or https:// URL; the value given is not one (not shown, as it may hold a password)."
        : `CALIBRE_MCP_SERVER_URL must be an http:// or https:// URL, got "${value}".`,
    );
  }
  return value.replace(/\/+$/, "");
}

/**
 * Folders calibre_add_books may read files from (#33): CALIBRE_MCP_ADD_ROOTS, split on the path
 * delimiter (`:` on macOS and Linux) and made absolute; by default the user's Documents and Downloads.
 */
function addRoots(raw: string | undefined): string[] {
  const value = text(raw);
  if (value === undefined) return [join(homedir(), "Documents"), join(homedir(), "Downloads")];
  return value
    .split(delimiter)
    .map((root) => root.trim())
    .filter(Boolean)
    .map((root) => resolve(root));
}

/**
 * CALIBRE_MCP_TEXT_CACHE_MB: how big the Book text cache may grow, in bytes; undefined when unset. 0 is refused: without
 * a cache `index build` converts a Book twice, for its text and for its Figures. Not a Setting: only the cache adapter reads it.
 */
export function textCacheBytes(env: NodeJS.ProcessEnv): number | undefined {
  const value = text(env["CALIBRE_MCP_TEXT_CACHE_MB"]);
  if (value === undefined) return undefined;
  if (!/^[1-9]\d*$/.test(value)) {
    throw new Error(`CALIBRE_MCP_TEXT_CACHE_MB must be a whole number of megabytes, 1 or more, got "${value}".`);
  }
  return Number(value) * 1024 * 1024;
}

export function loadSettings(env: NodeJS.ProcessEnv): Settings {
  const settings: Settings = {
    serverUrl: serverUrl(env["CALIBRE_MCP_SERVER_URL"]),
    writeEnabled: isOn(env["CALIBRE_MCP_ENABLE_WRITE"]),
    // The total of every read but a Format download, whose caller gives its own, at most 45 s (ADR-0063).
    // Each stays below the MCP client's own tool timeout (60 s by default), so a busy Calibre ends in
    // our `timeout` error, not in a client that gave up first.
    requestTimeoutMs: 10_000,
    maxRetries: 2,
    retryBaseDelayMs: 250,
    totalDeadlineMs: 25_000,
    addRoots: addRoots(env["CALIBRE_MCP_ADD_ROOTS"]),
  };
  const username = text(env["CALIBRE_MCP_USERNAME"]);
  // A password is kept as typed (spaces can be part of it); only an all-blank one counts as unset.
  const password = env["CALIBRE_MCP_PASSWORD"];
  const library = text(env["CALIBRE_MCP_LIBRARY"]);
  if (library) settings.library = library;
  if (username) settings.username = username;
  if (password?.trim()) settings.password = password;
  return settings;
}

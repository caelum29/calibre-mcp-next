// Settings adapter: reads the server's configuration from environment variables. A bad value is a
// startup error (the process cannot do anything useful with it), not a failed tool result.
import { homedir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import type { Settings } from "../../app/ports/runtime.js";
import { isToolset, TOOLSETS, type Toolset } from "../../domain/kernel/toolset.js";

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
 * The Toolsets CALIBRE_MCP_TOOLSETS turns on (#178): comma-separated, trimmed, any case, empty
 * entries dropped. Unset or empty turns every one on; `core` is on whatever the list says (ADR-0024).
 */
function toolsets(raw: string | undefined): readonly Toolset[] {
  const entries = (raw ?? "")
    .split(",")
    .map((name) => name.trim())
    .filter(Boolean);
  if (entries.length === 0) return TOOLSETS;
  const unknown = entries.filter((name) => !isToolset(name.toLowerCase()));
  if (unknown.length > 0) {
    // A typo would silently hide tools: stop at startup, as a malformed URL does.
    const quoted = unknown.map((name) => `"${name}"`).join(", ");
    throw new Error(
      `CALIBRE_MCP_TOOLSETS names ${unknown.length === 1 ? "an unknown Toolset" : "unknown Toolsets"}: ${quoted}. Valid names: ${TOOLSETS.join(", ")}.`,
    );
  }
  const names = new Set(entries.map((name) => name.toLowerCase()));
  return TOOLSETS.filter((toolset) => toolset === "core" || names.has(toolset));
}

export function loadSettings(env: NodeJS.ProcessEnv): Settings {
  const settings: Settings = {
    serverUrl: serverUrl(env["CALIBRE_MCP_SERVER_URL"]),
    writeEnabled: isOn(env["CALIBRE_MCP_ENABLE_WRITE"]),
    // The total stays below the MCP client's own tool timeout (60 s by default), so a busy
    // Calibre ends in our `timeout` error, not in a client that gave up first.
    requestTimeoutMs: 10_000,
    maxRetries: 2,
    retryBaseDelayMs: 250,
    totalDeadlineMs: 25_000,
    addRoots: addRoots(env["CALIBRE_MCP_ADD_ROOTS"]),
    toolsets: toolsets(env["CALIBRE_MCP_TOOLSETS"]),
  };
  const username = text(env["CALIBRE_MCP_USERNAME"]);
  // A password is kept as typed (spaces can be part of it); only an all-blank one counts as unset.
  const password = env["CALIBRE_MCP_PASSWORD"];
  if (username) settings.username = username;
  if (password?.trim()) settings.password = password;
  return settings;
}

// The Calibre version, read from the Content Server's `Server: calibre X` response header
// (ADR-0002: no calibredb, so no `calibredb --version`). Calibre 9.18 added the commands behind
// annotations and notes, so those calls check it first. Ported from calibre-mcp #499, D-029.

/** A parsed Calibre version; `text` is what Calibre printed (`9.18`, `9.18.1`). */
export interface CalibreVersion {
  text: string;
  major: number;
  minor: number;
  patch: number;
}

/** A version, or "unknown" when the server sent no `Server: calibre X` header. */
export type CalibreVersionInfo = CalibreVersion | "unknown";

// `calibre 9.19.0`: the product token Calibre's Content Server sends as its Server header.
const SERVER_HEADER = /^calibre (\d+)\.(\d+)(?:\.(\d+))?/;

/** Parse the `Server` response header; "unknown" when absent or not Calibre's. */
export function parseServerHeader(header: string | undefined): CalibreVersionInfo {
  const m = SERVER_HEADER.exec(header ?? "");
  if (!m) return "unknown";
  const [, major, minor, patch] = m;
  return {
    text: patch === undefined ? `${major}.${minor}` : `${major}.${minor}.${patch}`,
    major: Number(major),
    minor: Number(minor),
    patch: patch === undefined ? 0 : Number(patch),
  };
}

/** True when `v` is `min` (`"9.18"`) or newer, compared numerically (9.9 < 9.18). */
export function isAtLeast(v: CalibreVersion, min: string): boolean {
  const [maj = 0, mnr = 0, pat = 0] = min.split(".").map(Number);
  if (v.major !== maj) return v.major > maj;
  if (v.minor !== mnr) return v.minor > mnr;
  return v.patch >= pat;
}

/** True when `version` is known and older than `since`: an unknown version lets the call go ahead. */
export function isKnownOlder(version: CalibreVersionInfo, since: string): boolean {
  throw new Error(`isKnownOlder: not implemented for ${String(version)} ${since}`);
}

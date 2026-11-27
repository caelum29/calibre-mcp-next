// What the Content Server says about its Libraries (`/ajax/library-info`) plus the facts read from
// the same response. Pure data: the adapter in src/adapters/ maps the raw JSON to these.
import type { CalibreVersionInfo } from "../content-server/calibre-version.js";

/** One Library: its Library ID (used in routes) and the display name the user sees. */
export interface Library {
  id: string;
  name: string;
}

/** How the Content Server asked this client to log in: `none` = anonymous access worked. */
export type AuthScheme = "none" | "digest" | "basic";

export interface LibraryInfo {
  libraries: Library[];
  /** Library ID the Content Server serves when none is named. */
  defaultLibraryId: string;
  calibreVersion: CalibreVersionInfo;
  authScheme: AuthScheme;
}

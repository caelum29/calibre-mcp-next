// DataDir adapter (ADR-0019): the platform's per-user data directory, named calibre-mcp-next until
// 1.0 so this server and the Old server never share a cache. CALIBRE_MCP_DATA_DIR overrides it.
import { homedir } from "node:os";
import { posix, win32 } from "node:path";
import type { DataDir } from "../../app/ports/storage.js";

const NAME = "calibre-mcp-next";

/** What the Data directory depends on, passed in so every platform can be tested anywhere. */
export interface DataDirInputs {
  env: NodeJS.ProcessEnv;
  platform: NodeJS.Platform;
  home: string;
}

/** The Data directory for a platform, its environment and the user's home directory. */
export function dataDirPath({ env, platform, home }: DataDirInputs): string {
  const explicit = env["CALIBRE_MCP_DATA_DIR"]?.trim();
  if (explicit) return explicit;
  if (platform === "darwin") return posix.join(home, "Library", "Application Support", NAME);
  if (platform === "win32") return win32.join(env["APPDATA"] ?? win32.join(home, "AppData", "Roaming"), NAME);
  return posix.join(env["XDG_DATA_HOME"] ?? posix.join(home, ".local", "share"), NAME);
}

/** The Data directory of this process. Nothing is created here: the first writer makes it. */
export function createDataDir(env: NodeJS.ProcessEnv): DataDir {
  const root = dataDirPath({ env, platform: process.platform, home: homedir() });
  return { root: () => root };
}

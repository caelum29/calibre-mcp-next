// RuntimeInfo adapter over the Node process and this package's package.json.
import { readFileSync } from "node:fs";
import type { RuntimeInfo } from "../../app/ports/runtime.js";

interface PackageIdentity {
  name: string;
  version: string;
}

/** Name and version from package.json, three levels above both src/adapters/runtime/ and dist/adapters/runtime/. */
function readPackage(): PackageIdentity {
  try {
    const raw: unknown = JSON.parse(readFileSync(new URL("../../../package.json", import.meta.url), "utf8"));
    if (typeof raw === "object" && raw !== null && "name" in raw && "version" in raw) {
      const { name, version } = raw;
      if (typeof name === "string" && typeof version === "string") return { name, version };
    }
  } catch {
    // fall through: ping must never fail because package.json is unreadable
  }
  const fallback: PackageIdentity = { name: "calibre-mcp-next", version: "0.0.0" };
  return fallback;
}

export function createNodeRuntime(): RuntimeInfo {
  const pkg = readPackage();
  return {
    serverName: () => pkg.name,
    serverVersion: () => pkg.version,
    nodeVersion: () => process.version,
    uptimeMs: () => process.uptime() * 1000,
  };
}

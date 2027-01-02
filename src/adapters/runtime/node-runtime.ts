// RuntimeInfo adapter over this package's package.json, and the checkout's built entry.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { RuntimeInfo } from "../../app/ports/runtime.js";

/**
 * The built entry of the checkout this server runs from, from src/ or from dist/: what a whole
 * command names before 1.0 (ADR-0067).
 */
export const DIST_ENTRY = fileURLToPath(new URL("../../../dist/main.js", import.meta.url));

interface PackageIdentity {
  name: string;
  version: string;
}

/** package.json three levels above both src/adapters/runtime/ and dist/adapters/runtime/. */
const PACKAGE_JSON = new URL("../../../package.json", import.meta.url);

const FALLBACK: PackageIdentity = { name: "calibre-mcp-next", version: "0.0.0-unknown" };

/** Name and version from a parsed package.json, or undefined when either is missing or not a string. */
function toPackageIdentity(json: unknown): PackageIdentity | undefined {
  if (typeof json !== "object" || json === null) return undefined;
  const { name, version }: { name?: unknown; version?: unknown } = json;
  return typeof name === "string" && typeof version === "string" ? { name, version } : undefined;
}

/** Name and version from the package.json at `packageJson`; ping must never fail because it is unreadable. */
function readPackage(packageJson: URL): PackageIdentity {
  let json: unknown = undefined;
  try {
    json = JSON.parse(readFileSync(packageJson, "utf8"));
  } catch {
    // missing or not JSON: json stays undefined, which is the fallback below
  }
  // parsed outside the try on purpose: a parser bug throws instead of passing as the fallback
  return toPackageIdentity(json) ?? FALLBACK;
}

/**
 * RuntimeInfo from the package.json at `packageJson` (this package's by default).
 * Never throws: an unreadable package.json yields version `0.0.0-unknown`, so ping still answers.
 */
export function createNodeRuntime(packageJson: URL = PACKAGE_JSON): RuntimeInfo {
  const pkg = readPackage(packageJson);
  return {
    serverName: () => pkg.name,
    serverVersion: () => pkg.version,
  };
}

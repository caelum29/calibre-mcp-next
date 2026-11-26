// Tells whether node_modules holds what pnpm-lock.yaml locks. A node_modules folder from before a
// lockfile change makes lint, typecheck and tests fail with errors that are not in the code (#78).
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const read = (path) => (existsSync(path) ? readFileSync(path, "utf8") : undefined);

/** True when the lockfile pnpm wrote into node_modules equals the checkout's pnpm-lock.yaml. */
export function isInstallCurrent(root) {
  const installed = read(join(root, "node_modules", ".pnpm", "lock.yaml"));
  return installed !== undefined && installed === read(join(root, "pnpm-lock.yaml"));
}

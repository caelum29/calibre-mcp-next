// Temp checkouts for the install-freshness tests (#78): two lockfiles on disk, no network.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach } from "vitest";

const scratch: string[] = [];
afterEach(() => {
  for (const dir of scratch.splice(0)) rmSync(dir, { recursive: true, force: true });
});

export function write(root: string, relative: string, content: string): void {
  mkdirSync(dirname(join(root, relative)), { recursive: true });
  writeFileSync(join(root, relative), content);
}

/** A directory with pnpm-lock.yaml and, when given, the lockfile pnpm leaves in node_modules. */
export function checkout(wanted: string, installed?: string): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "install-")));
  scratch.push(root);
  write(root, "pnpm-lock.yaml", wanted);
  if (installed !== undefined) write(root, "node_modules/.pnpm/lock.yaml", installed);
  return root;
}

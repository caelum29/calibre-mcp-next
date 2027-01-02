// The file TextCache and the cold entries of a batch read: the contract, and that they stay cold for another process.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll } from "vitest";
import type { TextCache } from "../../../src/app/ports/storage.js";
import { createFileTextCache } from "../../../src/adapters/storage/file-text-cache.js";
import { describeColdTextCache } from "../../contracts/text-cache-cold.contract.js";

const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

/** Makes a cache in a folder of its own, on a clock that moves one second per reading. */
function caches(maxBytes: number): () => TextCache {
  const root = mkdtempSync(join(tmpdir(), "text-cache-cold-"));
  dirs.push(root);
  let time = Date.parse("2026-11-26T00:00:00Z");
  return () => createFileTextCache({ dataDir: { root: () => root }, maxBytes, now: () => (time += 1000) });
}

describeColdTextCache("files in the Data directory", (maxBytes) => Promise.resolve(caches(maxBytes)()));

// a build is one process and the server another
describeColdTextCache("files, each call by another process", (maxBytes) => {
  const open = caches(maxBytes);
  return Promise.resolve({
    get: (...args) => open().get(...args),
    put: (...args) => open().put(...args),
  });
});

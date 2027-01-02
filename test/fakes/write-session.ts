// The recorder's write session (ADR-0025): `pnpm record:fixtures` records writes from a Content
// Server it starts itself on a fresh copy of the Test library, so every run starts from the same
// Library and a write can never reach the Test library itself or a personal Library.
import { existsSync } from "node:fs";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { LIBRARY, WRITE_SERVER_FLAGS } from "./record-targets.js";

// loopback only: Calibre allows local writes without a login only to local clients
const HOST = "127.0.0.1";

/** Starts a Content Server; the recorder's runs calibre-server, tests pass a fake. */
export interface ServerSpawner {
  /** Resolves once the server answers at `base`; rejects when it cannot start. */
  start(args: readonly string[], base: string): Promise<RunningServer>;
}

/** A Content Server the session started. */
export interface RunningServer {
  stop(): Promise<void>;
  /** Settles when the server process ends by itself; absent in a fake that never ends. */
  exited?: Promise<unknown>;
}

/** Where the Test library is, where its copy goes, and how to serve it. */
export interface WriteSessionOptions {
  /** The Test library (assets/test-library): copied, never served or written. */
  source: string;
  /** The directory the copy's own temp directory is made in. */
  tmpRoot: string;
  port: number;
  spawner: ServerSpawner;
  /** The flags the server starts with, before the Library; local writes when absent. */
  flags?: readonly string[];
  /** Files deleted from the copy before the server starts, by their paths inside the Library. */
  missing?: readonly string[] | undefined;
}

/** The arguments of a Content Server on `library`: loopback only, then `flags`, then the Library. */
export function serverArgs(options: { port: number; library: string; flags: readonly string[] }): string[] {
  return ["--port", String(options.port), "--listen-on", HOST, ...options.flags, options.library];
}

/** Run `record` against a Content Server started with `flags` on a fresh copy of the Test library. */
export async function withWriteSession<T>(
  options: WriteSessionOptions,
  record: (base: string, server: RunningServer) => Promise<T>,
): Promise<T> {
  const { source, tmpRoot, port, spawner, flags = WRITE_SERVER_FLAGS["local-write"], missing = [] } = options;
  if (!existsSync(join(source, "metadata.db"))) {
    throw new Error(`${source} has no metadata.db, so it is no Calibre library: refusing to record writes from it.`);
  }
  const dir = await mkdtemp(join(tmpRoot, "calibre-mcp-record-"));
  try {
    // Calibre takes the Library ID from the directory name: the copy keeps `test-library`.
    const library = join(dir, LIBRARY);
    // a worktree's assets/test-library is a link to the main checkout's: copy what it points to
    await cp(source, library, { recursive: true, dereference: true });
    // without `force`: a path that names no file would leave a recording of an intact Library
    for (const file of missing) await rm(join(library, file));
    const args = serverArgs({ port, library, flags });
    const base = `http://${HOST}:${port}`;
    const server = await spawner.start(args, base);
    try {
      return await record(base, server);
    } finally {
      await server.stop();
    }
  } finally {
    await rm(dir, { recursive: true });
  }
}

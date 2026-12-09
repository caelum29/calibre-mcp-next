// `pnpm test-library:serve` and the server `pnpm test-library:call` starts: a Content Server on a
// fresh copy of the Test library, on a loopback port the OS hands out (docs/test-library.md).
import type { ServerSpawner } from "../../../test/fakes/write-session.js";

/** Where the Test library is, where its copy goes and how a server is started. */
export interface TestLibraryServerOptions {
  source: string;
  tmpRoot: string;
  spawner: ServerSpawner;
}

/** A free loopback port: the OS hands one out, and none is handed out twice while one is held. */
export function freePort(): Promise<number> {
  throw new Error("not implemented: freePort");
}

/** Run `use` against a server on a fresh copy of the Test library; the copy is gone afterwards. */
export function withTestLibraryServer<T>(
  options: TestLibraryServerOptions,
  use: (base: string) => Promise<T>,
): Promise<T> {
  throw new Error(`not implemented: withTestLibraryServer ${options.source} ${String(use)}`);
}

/** What `serve` prints and when it stops. */
export interface ServeOptions extends TestLibraryServerOptions {
  /** The base URL: the only line on stdout. */
  print(line: string): void;
  /** Everything else, for stderr. */
  log(line: string): void;
  /** Resolves on SIGINT or SIGTERM. */
  stopped: Promise<void>;
}

/** Serves until `stopped`, then deletes the copy. Resolves the exit code: 0 stopped, 1 failed to start. */
export function runServe(options: ServeOptions): Promise<number> {
  throw new Error(`not implemented: runServe ${options.source}`);
}

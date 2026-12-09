// `pnpm test-library:serve` and the server `pnpm test-library:call` starts: a Content Server on a
// fresh copy of the Test library, on a loopback port the OS hands out (docs/test-library.md).
import { createServer } from "node:net";
import { type ServerSpawner, withWriteSession } from "../../../test/fakes/write-session.js";

const HOST = "127.0.0.1";

/** Where the Test library is, where its copy goes and how a server is started. */
export interface TestLibraryServerOptions {
  source: string;
  tmpRoot: string;
  spawner: ServerSpawner;
}

/** A free loopback port: the OS hands one out, and none is handed out twice while one is held. */
export async function freePort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((resolve, reject) => {
    probe.once("error", reject);
    probe.listen(0, HOST, resolve);
  });
  const address = probe.address();
  await new Promise<void>((resolve) => {
    probe.close(() => resolve());
  });
  if (typeof address !== "object" || address === null) throw new Error("the OS gave no port");
  return address.port;
}

/** Run `use` against a server on a fresh copy of the Test library; the copy is gone afterwards. */
export async function withTestLibraryServer<T>(
  options: TestLibraryServerOptions,
  use: (base: string) => Promise<T>,
): Promise<T> {
  const { source, tmpRoot, spawner } = options;
  return withWriteSession({ source, tmpRoot, port: await freePort(), spawner }, use);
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
export async function runServe(options: ServeOptions): Promise<number> {
  try {
    await withTestLibraryServer(options, async (base) => {
      options.log(`serving a copy of the Test library at ${base}; stop with Ctrl+C`);
      options.print(base);
      await options.stopped;
    });
    return 0;
  } catch (error) {
    // a busy port or a missing calibre-debug ends here: it never moves to another address
    options.log(`test-library:serve failed: ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }
}

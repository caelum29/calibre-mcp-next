// The recorder's write session (ADR-0025): `pnpm record:fixtures` records writes from a Content
// Server it starts itself on a fresh copy of the Test library, so every run starts from the same
// Library and a write can never reach the Test library itself or a personal Library.

/** Starts a Content Server; the recorder's runs calibre-server, tests pass a fake. */
export interface ServerSpawner {
  /** Resolves once the server answers on its port; rejects when it cannot start. */
  start(args: readonly string[]): Promise<RunningServer>;
}

/** A Content Server the session started. */
export interface RunningServer {
  stop(): Promise<void>;
}

/** Where the Test library is, where its copy goes, and how to serve it. */
export interface WriteSessionOptions {
  /** The Test library (assets/test-library): copied, never served or written. */
  source: string;
  /** The directory the copy's own temp directory is made in. */
  tmpRoot: string;
  port: number;
  spawner: ServerSpawner;
}

/** Run `record` against a Content Server with local writes on a fresh copy of the Test library. */
export function withWriteSession<T>(_options: WriteSessionOptions, _record: (base: string) => Promise<T>): Promise<T> {
  throw new Error("not implemented");
}

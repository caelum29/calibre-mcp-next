// Where `pnpm tool:eval` starts the server from (#469): this checkout, or with `--server-ref <sha>`
// another commit, checked out in a throwaway worktree, so a baseline runs the old server against
// the current runner and cases.

/** A checkout of one commit, and a way to remove it. */
export interface Checkout {
  root: string;
  remove(): void;
}

/** Checks out `ref` of the repository at `repoRoot`. */
export type CheckoutAt = (repoRoot: string, ref: string) => Checkout;

/** Where the server comes from. */
export interface ServerSource {
  repoRoot: string;
  /** The commit to run the server from; this checkout when unset. */
  serverRef?: string | undefined;
  /** How a commit is checked out: a git worktree unless a test gives another. */
  checkout?: CheckoutAt | undefined;
}

/** Runs `use` with the root to start the server from, and removes a checkout afterwards. */
export async function withServerRoot<T>(source: ServerSource, use: (root: string) => Promise<T>): Promise<T> {
  throw new Error(`not implemented: withServerRoot of ${source.repoRoot} for ${typeof use}`);
}

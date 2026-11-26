// Types for install-current.mjs, so the TypeScript tests can import it without allowJs.
/** True when the lockfile pnpm wrote into node_modules equals the checkout's pnpm-lock.yaml. */
export function isInstallCurrent(root: string): boolean;

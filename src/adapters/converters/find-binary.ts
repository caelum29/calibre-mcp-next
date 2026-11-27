// Finds a local program (ADR-0004): on PATH first, then in the install directories an MCP client's
// short PATH often leaves out (Homebrew, /usr/local, Calibre.app, Calibre on Windows).
import { existsSync } from "node:fs";
import { delimiter, join } from "node:path";

/** Install directories searched after PATH. */
export const EXTRA_DIRS =
  process.platform === "win32"
    ? [String.raw`C:\Program Files\Calibre2`]
    : ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/Applications/calibre.app/Contents/MacOS"];

/** The absolute path of `name` on PATH or in `extraDirs`; undefined when it is not installed. */
export function findBinary(
  env: NodeJS.ProcessEnv,
  name: string,
  extraDirs: readonly string[] = EXTRA_DIRS,
): string | undefined {
  const dirs = [...(env["PATH"] ?? "").split(delimiter).filter((d) => d !== ""), ...extraDirs];
  const exe = process.platform === "win32" ? ".exe" : "";
  return dirs.map((dir) => join(dir, name + exe)).find((path) => existsSync(path));
}

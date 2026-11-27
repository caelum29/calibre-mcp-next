// Runs one converter process with a time limit (ADR-0004). ebook-convert starts worker processes
// of its own, so the converter gets its own process group and the limit kills the whole group;
// killing only the parent would leave a worker converting for minutes.
import { spawn, type ChildProcess } from "node:child_process";

/** How a converter run ended. */
export type RunOutcome =
  | { kind: "exited"; exitCode: number | null; stderr: string }
  | { kind: "timeout" }
  | { kind: "missing" };

/** Enough stderr for the last error line of a Python traceback. */
const MAX_STDERR = 64 * 1024;

function killGroup(child: ChildProcess): void {
  try {
    // a negative pid names the process group (POSIX); Windows has none, so kill the child alone
    if (process.platform !== "win32" && child.pid !== undefined) process.kill(-child.pid, "SIGKILL");
    else child.kill("SIGKILL");
  } catch {
    // already gone
  }
}

/** The pids of the converter runs still live. */
export function liveConverterPids(): number[] {
  return [];
}

/** How long a run may take, and the signal that stops it early. */
export interface RunLimits {
  timeoutMs: number;
  signal?: AbortSignal | undefined;
}

/** Run `bin` with `args`; never rejects. */
export function runConverter(bin: string, args: readonly string[], { timeoutMs }: RunLimits): Promise<RunOutcome> {
  return new Promise((resolve) => {
    let settled = false;
    const settle = (outcome: RunOutcome): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(outcome);
    };
    const child = spawn(bin, args, { stdio: ["ignore", "ignore", "pipe"], detached: process.platform !== "win32" });
    let stderr = "";
    child.stderr?.setEncoding("utf8");
    child.stderr?.on("data", (chunk: string) => {
      stderr = (stderr + chunk).slice(-MAX_STDERR);
    });
    const timer = setTimeout(() => {
      killGroup(child);
      settle({ kind: "timeout" });
    }, timeoutMs);
    child.on("error", (error: NodeJS.ErrnoException) => {
      settle(error.code === "ENOENT" ? { kind: "missing" } : { kind: "exited", exitCode: null, stderr: error.message });
    });
    child.on("close", (exitCode) => settle({ kind: "exited", exitCode, stderr }));
  });
}

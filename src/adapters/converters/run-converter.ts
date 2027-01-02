// Runs one converter process with a time limit (ADR-0004). ebook-convert starts worker processes
// of its own, so the converter gets its own process group and the limit kills the whole group;
// killing only the parent would leave a worker converting for minutes. A run also stops when its
// signal aborts (the server shutting down, #150, or the tool call cancelled, #151), and
// process.exit() kills every live group.
// SIGKILL of the server runs no handler at all, and macOS has no parent-death signal: that case
// still leaves the converter running until it finishes.
import { spawn, type ChildProcess } from "node:child_process";

/** How a converter run ended. */
export type RunOutcome =
  /** `stdout` only when the run captured it (pdfinfo reports there). */
  | { kind: "exited"; exitCode: number | null; stderr: string; stdout?: string }
  | { kind: "timeout" }
  /** Stopped by its signal before it ended. */
  | { kind: "aborted" }
  | { kind: "missing" };

/** How long a run may take, and the signal that stops it early. */
export interface RunLimits {
  timeoutMs: number;
  /** Aborted on shutdown (#150) or a cancelled call (#151): a run in flight is killed with its group. */
  signal?: AbortSignal | undefined;
  /** Keep what the program prints; the converters write files, so they leave it off. */
  captureStdout?: boolean;
  /** How much of it to keep, in characters; 64 K by default. */
  maxStdoutChars?: number | undefined;
}

/**
 * A signal that aborts when either one does: an adapter's shutdown signal and a call's own (#151).
 * Undefined when neither is given; a lone signal is passed on as it is.
 */
export function anySignal(shutdown: AbortSignal | undefined, call: AbortSignal | undefined): AbortSignal | undefined {
  if (shutdown === undefined) return call;
  if (call === undefined) return shutdown;
  return AbortSignal.any([shutdown, call]);
}

/** Enough stderr for the last error line of a Python traceback. */
const MAX_STDERR = 64 * 1024;
/** A report such as pdfinfo's is a few lines. */
const DEFAULT_MAX_STDOUT = 64 * 1024;

// The converters still running, so process.exit() can kill them: a detached group outlives us.
const running = new Set<ChildProcess>();

function killGroup(child: ChildProcess): void {
  try {
    // a negative pid names the process group (POSIX); Windows has none, so kill the child alone
    if (process.platform !== "win32" && child.pid !== undefined) process.kill(-child.pid, "SIGKILL");
    else child.kill("SIGKILL");
  } catch {
    // already gone
  }
}

/** SIGKILL every live converter group; the process "exit" handler, so it is synchronous. */
export function killLiveConverters(): void {
  for (const child of running) killGroup(child);
}

// once, when this module loads: process.exit() skips the Nest shutdown hooks
process.on("exit", killLiveConverters);

/** The pids of the converter runs still live: the tracking that shutdown and process exit kill. */
export function liveConverterPids(): number[] {
  return [...running].flatMap((child) => child.pid ?? []);
}

/** Run `bin` with `args`; never rejects. */
export function runConverter(bin: string, args: readonly string[], limits: RunLimits): Promise<RunOutcome> {
  const { timeoutMs, signal, maxStdoutChars = DEFAULT_MAX_STDOUT } = limits;
  if (signal?.aborted) return Promise.resolve({ kind: "aborted" });
  return new Promise((resolve) => {
    let settled = false;
    const settle = (outcome: RunOutcome): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      running.delete(child);
      resolve(outcome);
    };
    const killAndSettle = (outcome: RunOutcome): void => {
      killGroup(child);
      settle(outcome);
    };
    const onAbort = (): void => killAndSettle({ kind: "aborted" });
    const out = limits.captureStdout === true ? "pipe" : "ignore";
    const child = spawn(bin, args, { stdio: ["ignore", out, "pipe"], detached: process.platform !== "win32" });
    running.add(child);
    let stderr = "";
    let stdout = "";
    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      stdout = (stdout + chunk).slice(0, maxStdoutChars);
    });
    child.stderr?.setEncoding("utf8");
    child.stderr?.on("data", (chunk: string) => {
      stderr = (stderr + chunk).slice(-MAX_STDERR);
    });
    const timer = setTimeout(() => killAndSettle({ kind: "timeout" }), timeoutMs);
    // settle removes the listener: a shared signal must not collect one per finished run
    signal?.addEventListener("abort", onAbort);
    child.on("error", (error: NodeJS.ErrnoException) => {
      settle(error.code === "ENOENT" ? { kind: "missing" } : { kind: "exited", exitCode: null, stderr: error.message });
    });
    child.on("close", (exitCode) => {
      const exited: RunOutcome = { kind: "exited", exitCode, stderr };
      if (limits.captureStdout === true) exited.stdout = stdout;
      settle(exited);
    });
  });
}

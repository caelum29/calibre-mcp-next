// The ServerSpawner that runs a real Content Server (docs/test-library.md): the recorder's write
// sessions and `pnpm test-library:serve` start servers through it. Its stdout goes to stderr.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { RunningServer, ServerSpawner } from "../../../test/fakes/write-session.js";

const START_TIMEOUT_MS = 60_000;
const STOP_TIMEOUT_MS = 10_000;

/** Polls the server until it answers, failing when its process exits first or it never answers. */
async function waitUntilServing(base: string, exited: Promise<unknown>): Promise<void> {
  let gone = false;
  // a spawn error (no such command) rejects `exited`: that is a process gone too
  const markGone = () => {
    gone = true;
  };
  void exited.then(markGone, markGone);
  const deadline = Date.now() + START_TIMEOUT_MS;
  while (!gone && Date.now() < deadline) {
    const answered = await fetch(new URL("/ajax/library-info", base)).then(
      (response) => response.ok,
      () => false,
    );
    if (answered) return;
    await sleep(250);
  }
  throw new Error(gone ? "the Content Server exited before it served" : "the Content Server did not answer in time");
}

/** True when something already answers at `base`. */
const answers = (base: string): Promise<boolean> =>
  fetch(new URL("/ajax/library-info", base)).then(
    () => true,
    () => false,
  );

/** Starts `command` (after `commandArgs`, e.g. a wrapper script) with the session's arguments; stopping it waits for the process to exit. */
export function calibreServer(command: string, commandArgs: readonly string[] = []): ServerSpawner {
  return {
    async start(args, base): Promise<RunningServer> {
      // a server already on the port would take the writes and pass the readiness poll
      if (await answers(base)) {
        throw new Error(`${base} already answers: stop that server, or move the recorder with RECORD_WRITE_PORT`);
      }
      const child = spawn(command, [...commandArgs, ...args], { stdio: ["ignore", 2, 2] });
      const exited = once(child, "exit");
      const stop = async () => {
        if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
        // a server that ignores SIGTERM must not keep the copy from being deleted
        const killer = setTimeout(() => child.kill("SIGKILL"), STOP_TIMEOUT_MS);
        await exited.catch(() => undefined);
        clearTimeout(killer);
      };
      try {
        await waitUntilServing(base, exited);
      } catch (error) {
        await stop();
        throw error;
      }
      return { stop, exited };
    },
  };
}

const WRAPPER = join(import.meta.dirname, "serve-wrapper.py");
const MAC_CALIBRE_DEBUG = "/Applications/calibre.app/Contents/MacOS/calibre-debug";

/**
 * The spawner of `pnpm test-library:serve` and `:call`: calibre-server through `calibre-debug` and the
 * committed wrapper, which works while the Calibre GUI runs. CALIBRE_DEBUG names another binary;
 * the Mac app's is not on PATH (a shell alias is not seen by `spawn`).
 */
export function wrappedCalibreServer(env: Readonly<Record<string, string | undefined>>): ServerSpawner {
  const command = env["CALIBRE_DEBUG"] ?? (existsSync(MAC_CALIBRE_DEBUG) ? MAC_CALIBRE_DEBUG : "calibre-debug");
  return calibreServer(command, ["-e", WRAPPER, "--"]);
}

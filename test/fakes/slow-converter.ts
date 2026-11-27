// A stand-in converter that never finishes (#150). Like ebook-convert it starts a worker process
// of its own, then records both pids and sleeps, so a test can stop the run and check that no
// process of it is left behind. Both give up after two minutes, so a failing test leaves no
// process for long. POSIX only: the wrapper is a shell script.
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const PROGRAM = `import { spawn } from "node:child_process";
import { renameSync, writeFileSync } from "node:fs";
const worker = spawn(process.execPath, ["-e", "setTimeout(() => {}, 120000)"], { stdio: "ignore" });
writeFileSync(process.argv[2] + ".tmp", process.pid + " " + worker.pid);
renameSync(process.argv[2] + ".tmp", process.argv[2]);
setTimeout(() => {}, 120000);
`;

/** The pids of a started stand-in converter and of the worker it started. */
export interface ConverterPids {
  converter: number;
  worker: number;
}

// how to read every installed stand-in's pids, so a test file can kill what a failing test left behind
const installed: (() => ConverterPids | undefined)[] = [];

/** SIGKILL every stand-in converter group this test file started; call it in `afterAll`. */
export function killStartedConverters(): void {
  for (const pids of installed.splice(0).map((read) => read())) {
    if (!pids) continue;
    const { converter, worker } = pids;
    for (const pid of [-converter, converter, worker]) {
      try {
        process.kill(pid, "SIGKILL");
      } catch {
        // already gone
      }
    }
  }
}

/** A stand-in converter installed as `<dir>/<name>`. */
export interface SlowConverter {
  /** The executable to run, or to find on PATH through `dir`. */
  bin: string;
  /** True once a run of it has written its pids. */
  hasStarted(): boolean;
  /** Resolves with both pids once a run of it has started its worker. */
  started(timeoutMs?: number): Promise<ConverterPids>;
}

const sleep = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

/** Install a stand-in converter named `name` in `dir` (created when missing). */
export function slowConverter(dir: string, name: string): SlowConverter {
  mkdirSync(dir, { recursive: true });
  const program = join(dir, `${name}.mjs`);
  const pidFile = join(dir, `${name}.pids`);
  writeFileSync(program, PROGRAM);
  const bin = join(dir, name);
  // exec: the converter's pid is node's own, not a shell's
  writeFileSync(bin, `#!/bin/sh\nexec "${process.execPath}" "${program}" "${pidFile}" "$@"\n`);
  chmodSync(bin, 0o755);
  const read = (): ConverterPids | undefined => {
    try {
      const [converter, worker] = readFileSync(pidFile, "utf8").split(" ").map(Number);
      return converter && worker ? { converter, worker } : undefined;
    } catch {
      return undefined;
    }
  };
  installed.push(read);
  return {
    bin,
    hasStarted: () => read() !== undefined,
    async started(timeoutMs = 10_000) {
      const deadline = Date.now() + timeoutMs;
      for (let pids = read(); Date.now() < deadline; pids = read()) {
        if (pids) return pids;
        await sleep(20);
      }
      throw new Error(`${name} did not start within ${timeoutMs} ms`);
    },
  };
}

/** True while a process with this pid exists (a zombie counts until it is reaped). */
export function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return !(error instanceof Error && "code" in error && error.code === "ESRCH");
  }
}

/** True when every pid is gone within `withinMs`. */
export async function allGone(pids: readonly number[], withinMs = 1000): Promise<boolean> {
  const deadline = Date.now() + withinMs;
  while (pids.some(isAlive)) {
    if (Date.now() >= deadline) return false;
    await sleep(20);
  }
  return true;
}

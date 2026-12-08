// `pnpm record:fixtures`: records Content Server responses from the Test library into
// test/fixtures/content-server/ (ADR-0015). Run on a machine with Calibre, against a Content
// Server that serves ONLY the Test library (assets/test-library). Refuses anything else, so a
// recording can never come from a personal library.
//
//   CALIBRE_MCP_SERVER_URL=http://localhost:8099 \
//   RECORD_DIGEST_URL=http://localhost:8098 \   # optional: server with --enable-auth (digest)
//   RECORD_BASIC_URL=http://localhost:8097 \    # optional: server with --auth-mode basic
//   pnpm record:fixtures [--only <substring>]...
//
// `--only` (repeatable, #435) records only the targets whose recording file name contains one of the
// substrings and deletes no fixture; a selected write replays its whole write session.
// Write targets (ADR-0025) are sent to Content Servers this script starts itself, one per
// WRITE_SERVER_FLAGS entry the targets name (local writes, read-only, a small body limit), each on
// a fresh copy of assets/test-library in a temp directory it deletes after.
// RECORD_CALIBRE_SERVER names the command that starts it (default `calibre-server`; a calibre-debug
// wrapper while the Calibre GUI runs, see docs/test-library.md); RECORD_WRITE_PORT its port (8096).
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import {
  CHALLENGE_TAGS,
  CHALLENGE_TARGETS,
  LIBRARY,
  OPEN_TARGETS,
  parseRecordArgs,
  type ReadJob,
  recordingFileName,
  recordPlan,
  WRITE_TARGETS,
  type WriteSessionJob,
  type WriteTarget,
  writeRecordingName,
} from "../test/fakes/record-targets.js";
import { toRecording } from "../test/fakes/recording.js";
import { type RunningServer, type ServerSpawner, withWriteSession } from "../test/fakes/write-session.js";

const OUT_DIR = join(import.meta.dirname, "..", "test", "fixtures", "content-server");
const TEST_LIBRARY = join(import.meta.dirname, "..", "assets", "test-library");
const START_TIMEOUT_MS = 60_000;
const STOP_TIMEOUT_MS = 10_000;
const LOOKUP_POLL_MS = 1000;
const LOOKUP_TIMEOUT_MS = 180_000;

/** Whether a metadata-download status says the lookup still runs: `{"running": true}`. */
function stillRunning(bytes: Uint8Array): boolean {
  try {
    const json: unknown = JSON.parse(new TextDecoder().decode(bytes));
    return typeof json === "object" && json !== null && "running" in json && json.running === true;
  } catch {
    return false;
  }
}

function fail(message: string): never {
  process.stderr.write(`record-fixtures: ${message}\n`);
  process.exit(1);
}

async function fetchRecording(base: string, target: string, tag?: string) {
  const response = await fetch(new URL(target, base), { redirect: "manual" });
  const headers = Object.fromEntries(response.headers.entries());
  const body = new Uint8Array(await response.arrayBuffer());
  const recording = toRecording({ target, status: response.status, headers, body });
  return { recording, name: recordingFileName(target, tag) };
}

/** Only the Test library may be recorded. */
async function assertTestLibrary(base: string): Promise<void> {
  const response = await fetch(new URL("/ajax/library-info", base));
  const info: unknown = await response.json();
  const map = typeof info === "object" && info !== null && "library_map" in info ? info.library_map : undefined;
  const ids = typeof map === "object" && map !== null ? Object.keys(map) : [];
  if (ids.length !== 1 || ids[0] !== LIBRARY) {
    fail(`${base} serves ${JSON.stringify(ids)}; expected only "${LIBRARY}". Refusing to record.`);
  }
}

/** Sends one write target and builds its recording, named by method, target and body hash. */
async function fetchWriteRecording(base: string, write: WriteTarget) {
  const { method, target, body } = write;
  // a redirect is recorded as Calibre sent it, like the reads
  const init: RequestInit = { method, redirect: "manual" };
  // the replay server hashes a body as JSON only under this content type, as the transport sends it
  if (body && "json" in body) {
    init.headers = { "content-type": "application/json" };
    init.body = JSON.stringify(body.json);
  } else if (body) {
    init.headers = { "content-type": "application/octet-stream" };
    init.body = body.bytes;
  }
  let response = await fetch(new URL(target, base), init);
  let bytes = new Uint8Array(await response.arrayBuffer());
  // #457: a metadata lookup runs for tens of seconds; only the answer that ends it is recorded
  const deadline = Date.now() + LOOKUP_TIMEOUT_MS;
  while (write.pollWhileRunning && stillRunning(bytes)) {
    if (Date.now() > deadline) throw new Error(`${target} still runs after ${LOOKUP_TIMEOUT_MS} ms`);
    await sleep(LOOKUP_POLL_MS);
    response = await fetch(new URL(target, base), init);
    bytes = new Uint8Array(await response.arrayBuffer());
  }
  const headers = Object.fromEntries(response.headers.entries());
  const recording = toRecording({ method, target, requestBody: body, status: response.status, headers, body: bytes });
  return { recording, name: writeRecordingName(write) };
}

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

/** Starts `command` with the session's arguments; stopping it waits for the process to exit. */
function calibreServer(command: string): ServerSpawner {
  return {
    async start(args, base): Promise<RunningServer> {
      // a server already on the port would take the writes and pass the readiness poll
      if (await answers(base)) throw new Error(`${base} already answers: stop that server or set RECORD_WRITE_PORT`);
      const child = spawn(command, args, { stdio: ["ignore", "inherit", "inherit"] });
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
      return { stop };
    },
  };
}

/** Writes one recording into the fixture directory and logs its status and what it records. */
async function saveRecording(name: string, recording: { status: number }, what: string): Promise<void> {
  await writeFile(join(OUT_DIR, `${name}.json`), `${JSON.stringify(recording, null, 2)}\n`);
  process.stderr.write(`${recording.status} ${what}\n`);
}

/**
 * Runs each write session in its fixed order on one fresh copy of the Test library, saving the
 * selected writes. Runs after the reads: if it fails, `git restore` the fixtures.
 */
async function recordWrites(sessions: readonly WriteSessionJob[]): Promise<void> {
  const port = Number(process.env["RECORD_WRITE_PORT"] ?? "8096");
  const spawner = calibreServer(process.env["RECORD_CALIBRE_SERVER"] ?? "calibre-server");
  // one server at a time, each on its own fresh copy, so each starts from the same Library
  for (const { server, flags, writes, save } of sessions) {
    await withWriteSession({ source: TEST_LIBRARY, tmpRoot: tmpdir(), port, spawner, flags }, async (base) => {
      await assertTestLibrary(base);
      // every write is sent, as later ones read what earlier ones wrote; only the selected are saved
      for (const write of writes) {
        const { recording, name } = await fetchWriteRecording(base, write);
        if (save.includes(write)) {
          await saveRecording(name, recording, `write ${write.method} ${write.target} (${server})`);
        }
      }
    });
  }
}

/** Records the reads: open targets on `open`, each challenge on its login scheme's server. */
async function recordReads(reads: readonly ReadJob[], open: string | undefined, challengeUrls: Map<string, string>) {
  for (const { target, tag } of reads) {
    const base = tag ? challengeUrls.get(tag) : open;
    if (!base) fail(`no server for ${tag ?? "open"} target ${target}`);
    const { recording, name } = await fetchRecording(base, target, tag);
    await saveRecording(name, recording, `${tag ?? "open"} ${target}`);
  }
}

/** CALIBRE_MCP_SERVER_URL, once it is known to serve only the Test library. */
async function readServer(): Promise<string> {
  const open = process.env["CALIBRE_MCP_SERVER_URL"];
  if (!open) fail("set CALIBRE_MCP_SERVER_URL to a Content Server serving assets/test-library");
  await assertTestLibrary(open);
  return open;
}

async function main(): Promise<void> {
  const args = parseRecordArgs(process.argv.slice(2));
  if ("error" in args) fail(args.error);
  // One Content Server per login scheme: RECORD_DIGEST_URL, RECORD_BASIC_URL; a challenge is recorded when it is set.
  const challengeUrls = new Map<string, string>();
  for (const tag of CHALLENGE_TAGS) {
    const base = process.env[`RECORD_${tag.toUpperCase()}_URL`];
    if (base) challengeUrls.set(tag, base);
  }
  const targets = {
    open: OPEN_TARGETS,
    challenge: CHALLENGE_TARGETS,
    tags: [...challengeUrls.keys()],
    write: WRITE_TARGETS,
  };
  const { reads, sessions, unmatched } = recordPlan(targets, args.only);
  // nothing is recorded when one substring matched nothing: a typo must not pass as a smaller run
  if (unmatched.length > 0) {
    const unset = CHALLENGE_TAGS.filter((tag) => !challengeUrls.has(tag)).map(
      (tag) => `RECORD_${tag.toUpperCase()}_URL`,
    );
    const hint = unset.length > 0 ? ` (a challenge target needs ${unset.join(" or ")}, which is not set)` : "";
    fail(`--only ${unmatched.map((substring) => JSON.stringify(substring)).join(", ")} matched no target${hint}`);
  }

  // the read server is checked before a full run empties the fixture directory
  const open = reads.length > 0 ? await readServer() : undefined;
  await mkdir(OUT_DIR, { recursive: true });
  // a selection keeps every other fixture as it is; a full run starts from an empty directory
  if (args.only.length === 0) {
    for (const file of await readdir(OUT_DIR)) if (file.endsWith(".json")) await rm(join(OUT_DIR, file));
  }
  await recordReads(reads, open, challengeUrls);
  await recordWrites(sessions);
}

await main();

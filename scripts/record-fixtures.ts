// `pnpm record:fixtures`: records Content Server responses from the Test library into
// test/fixtures/content-server/ (ADR-0015). Run on a machine with Calibre, against a Content
// Server that serves ONLY the Test library (assets/test-library). Refuses anything else, so a
// recording can never come from a personal library.
//
//   CALIBRE_MCP_SERVER_URL=http://localhost:8099 \
//   RECORD_DIGEST_URL=http://localhost:8098 \   # optional: server with --enable-auth (digest)
//   RECORD_BASIC_URL=http://localhost:8097 \    # optional: server with --auth-mode basic
//   pnpm record:fixtures
import { mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  CHALLENGE_TAGS,
  CHALLENGE_TARGETS,
  LIBRARY,
  OPEN_TARGETS,
  recordingFileName,
} from "../test/fakes/record-targets.js";
import { toRecording } from "../test/fakes/recording.js";

const OUT_DIR = join(import.meta.dirname, "..", "test", "fixtures", "content-server");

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

async function main(): Promise<void> {
  const open = process.env["CALIBRE_MCP_SERVER_URL"];
  if (!open) fail("set CALIBRE_MCP_SERVER_URL to a Content Server serving assets/test-library");
  await assertTestLibrary(open);
  await mkdir(OUT_DIR, { recursive: true });
  for (const file of await readdir(OUT_DIR)) if (file.endsWith(".json")) await rm(join(OUT_DIR, file));

  const jobs: { base: string; target: string; tag?: string }[] = OPEN_TARGETS.map((target) => ({ base: open, target }));
  // One Content Server per login scheme: RECORD_DIGEST_URL, RECORD_BASIC_URL.
  for (const tag of CHALLENGE_TAGS) {
    const base = process.env[`RECORD_${tag.toUpperCase()}_URL`];
    if (base) jobs.push(...CHALLENGE_TARGETS.map((target) => ({ base, target, tag })));
  }

  for (const { base, target, tag } of jobs) {
    const { recording, name } = await fetchRecording(base, target, tag);
    await writeFile(join(OUT_DIR, `${name}.json`), `${JSON.stringify(recording, null, 2)}\n`);
    process.stderr.write(`${recording.status} ${tag ?? "open"} ${target}\n`);
  }
}

await main();

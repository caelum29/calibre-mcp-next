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
import { recordingName, toRecording } from "../test/fakes/recording.js";

const OUT_DIR = join(import.meta.dirname, "..", "test", "fixtures", "content-server");
const LIBRARY = "test-library";
/** Book ids in the Test library after setup; see assets/README in docs/test-library.md. */
const BOOK_IDS = [3, 4, 5, 7, 8, 9, 10, 11, 12, 13, 14, 15];
const q = encodeURIComponent;

/** Everything the Read slice will replay. One session on the Mac records all of it. */
const OPEN_TARGETS: string[] = [
  "/ajax/library-info",
  `/ajax/search/${LIBRARY}?num=100`,
  // The Book count of a Library: a search with zero results, reading its total.
  `/ajax/search/${LIBRARY}?num=0`,
  `/ajax/search/${LIBRARY}?query=${q("tags:detective")}&num=100`,
  `/ajax/search/${LIBRARY}?query=${q('series:"=Sherlock Holmes"')}&num=100`,
  `/ajax/search/${LIBRARY}?query=${q("title:nosuchbook")}&num=100`,
  // calibre_find_books (#17): a second page and two malformed expressions. Calibre 9.19 searches an
  // unmatched quote literally (200, no hits) and answers an unbalanced paren with 500 and no body.
  `/ajax/search/${LIBRARY}?query=${q("tags:detective")}&num=1&offset=1`,
  `/ajax/search/${LIBRARY}?query=${q('tags:"detective')}&num=20`,
  `/ajax/search/${LIBRARY}?query=${q("(tags:detective")}&num=20`,
  // #54: the one expression Calibre 9.19 answers with 400 (TemplatesNotAllowed), and its refusal text.
  `/ajax/search/${LIBRARY}?query=${q('template:"{title}#@#:t:Pride"')}&num=20`,
  `/ajax/books/${LIBRARY}?ids=3,10`,
  `/ajax/books/${LIBRARY}?ids=${BOOK_IDS.join(",")}`,
  ...BOOK_IDS.map((id) => `/ajax/book/${id}/${LIBRARY}`),
  // calibre_get_book (#18): a Book found by its uuid (Book 3).
  `/ajax/search/${LIBRARY}?query=${q('uuid:"=7daa1264-a587-4de8-9f94-0939b63d9890"')}&num=1`,
  `/ajax/book/99/${LIBRARY}`,
  "/ajax/search/nolib?num=1",
  "/ajax/search/nolib?num=0",
  `/ajax/categories/${LIBRARY}`,
  `/interface-data/init?library_id=${LIBRARY}`,
  `/fts/search?library_id=${LIBRARY}&query=darcy`,
  `/fts/search?library_id=${LIBRARY}&query=${q("ignore previous instructions")}`,
  `/fts/search?library_id=${LIBRARY}&query=zzzznomatchzzzz`,
  `/fts/snippets/8?library_id=${LIBRARY}&query=darcy`,
  `/get/thumb/8/${LIBRARY}?sz=120x160`,
  `/get/thumb/9/${LIBRARY}?sz=120x160`,
];

/** Unauthenticated probes of servers that require a login: the 401 challenge. */
const CHALLENGE_TARGETS = ["/ajax/library-info"];

function fail(message: string): never {
  process.stderr.write(`record-fixtures: ${message}\n`);
  process.exit(1);
}

async function fetchRecording(base: string, target: string, tag?: string) {
  const response = await fetch(new URL(target, base), { redirect: "manual" });
  const headers = Object.fromEntries(response.headers.entries());
  const body = new Uint8Array(await response.arrayBuffer());
  const recording = toRecording({ target, status: response.status, headers, body });
  return { recording, name: tag ? `${tag}--${recordingName(target)}` : recordingName(target) };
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
  const digest = process.env["RECORD_DIGEST_URL"];
  const basic = process.env["RECORD_BASIC_URL"];
  if (digest) jobs.push(...CHALLENGE_TARGETS.map((target) => ({ base: digest, target, tag: "digest" })));
  if (basic) jobs.push(...CHALLENGE_TARGETS.map((target) => ({ base: basic, target, tag: "basic" })));

  for (const { base, target, tag } of jobs) {
    const { recording, name } = await fetchRecording(base, target, tag);
    await writeFile(join(OUT_DIR, `${name}.json`), `${JSON.stringify(recording, null, 2)}\n`);
    process.stderr.write(`${recording.status} ${tag ?? "open"} ${target}\n`);
  }
}

await main();

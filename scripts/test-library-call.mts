// `pnpm test-library:call <tool> [key=value | key:=json]... [--url <url>]`: calls one tool of this repo's
// server against the Test library and prints the result text (docs/test-library.md). Without --url it
// serves its own copy for the call; the server under test can only be pointed at the Test library.
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCall } from "./lib/test-library/call.mjs";
import { wrappedCalibreServer } from "./lib/test-library/spawner.mjs";
import { connectServerWith } from "./lib/tool-eval/server-tools.mjs";

const REPO_ROOT = join(import.meta.dirname, "..");
// the Write gate stays off unless the caller's environment turns it on
const gate = process.env["CALIBRE_MCP_ENABLE_WRITE"];

process.exitCode = await runCall({
  argv: process.argv.slice(2),
  env: process.env,
  source: join(REPO_ROOT, "assets", "test-library"),
  tmpRoot: tmpdir(),
  spawner: wrappedCalibreServer(process.env),
  connect: (url) => connectServerWith(REPO_ROOT, url, gate === undefined ? {} : { CALIBRE_MCP_ENABLE_WRITE: gate }),
  print: (text) => process.stdout.write(`${text}\n`),
  log: (line) => process.stderr.write(`${line}\n`),
});

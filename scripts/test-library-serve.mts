// `pnpm test-library:serve`: serves a fresh copy of the Test library on 127.0.0.1 on a free port for a
// live check (docs/test-library.md). The base URL is the only line on stdout; the copy is deleted on
// SIGINT or SIGTERM, or when the server cannot start. It never moves to another address.
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runServe } from "./lib/test-library/serve.mjs";
import { wrappedCalibreServer } from "./lib/test-library/spawner.mjs";

const stopped = new Promise<void>((resolve) => {
  process.once("SIGINT", resolve);
  process.once("SIGTERM", resolve);
});

process.exitCode = await runServe({
  source: join(import.meta.dirname, "..", "assets", "test-library"),
  tmpRoot: tmpdir(),
  spawner: wrappedCalibreServer(process.env),
  print: (line) => process.stdout.write(`${line}\n`),
  log: (line) => process.stderr.write(`${line}\n`),
  stopped,
});

// The process entry of a build that embeds (#994): the command line as src/main.ts boots it, with the hash embedder in
// the place of the model, so that the real entry needs no setting for tests.
import { runCommandLine } from "../../src/cli.js";
import { loadRuntime } from "../../src/load-runtime.js";
import { hashEmbedder } from "./hash-embedder.js";

process.exitCode = await runCommandLine(process.argv.slice(2), {
  ...loadRuntime(process.env),
  embedder: hashEmbedder,
});

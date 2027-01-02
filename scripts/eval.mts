// `pnpm eval --gate`: checks the ranking against the Old server's Baseline (test/eval/retrieval/README.md).
import { connected } from "../test/eval/retrieval/connected.js";
import { gateMain } from "../test/eval/retrieval/gate.js";

process.exitCode = await gateMain(process.argv.slice(2), connected);

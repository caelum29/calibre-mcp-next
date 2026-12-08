// Spike (claude -p research): runs a few eval cases through `claude -p` on the subscription, scores
// them with the eval's own scorer, and prints one JSON line per case and mode. Never part of
// `pnpm check` or CI. Test library only, as pnpm tool:eval.
//
//   CALIBRE_MCP_SERVER_URL=http://127.0.0.1:8099 node --import tsx spike/claude-p/run-spike.mts \
//     --case en-pasted-note [--mode all|deferred] [--refusal proxy|permission] [--repeat 1] [--tap URL]
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { parseCases } from "../../scripts/lib/tool-eval/case.mjs";
import type { Mode } from "../../scripts/lib/tool-eval/run.mjs";
import { scoreCase } from "../../scripts/lib/tool-eval/score.mjs";
import { connectServer, servesOnlyTestLibrary } from "../../scripts/lib/tool-eval/server-tools.mjs";
import { playCaseCli, type Refusal } from "./cli-player.mjs";

const REPO_ROOT = join(import.meta.dirname, "..", "..");
const { values } = parseArgs({
  options: {
    case: { type: "string", multiple: true },
    mode: { type: "string", multiple: true },
    refusal: { type: "string", default: "proxy" },
    model: { type: "string", default: "claude-haiku-5-5" },
    repeat: { type: "string", default: "1" },
    concurrency: { type: "string", default: "1" },
    tap: { type: "string" },
  },
});
const serverUrl = process.env["CALIBRE_MCP_SERVER_URL"] ?? "";
const only = await servesOnlyTestLibrary(serverUrl);
if (!only.ok) throw new Error(`${serverUrl} is not the Test library`);

const files = ["cases", "holdout"].flatMap((folder) =>
  readdirSync(join(REPO_ROOT, "eval/tool-selection", folder))
    .filter((n) => n.endsWith(".json"))
    .map((n) => ({
      path: join(folder, n),
      text: readFileSync(join(REPO_ROOT, "eval/tool-selection", folder, n), "utf8"),
    })),
);
const cases = parseCases(files).filter((c) => (values.case ?? []).includes(c.id));
const modes = (values.mode ?? ["all", "deferred"]) as Mode[];
const server = await connectServer(REPO_ROOT, serverUrl);
const catalog = server.catalog;
await server.close();

const jobs = Array.from({ length: Number(values.repeat) }, () =>
  modes.flatMap((mode) => cases.map((c) => ({ c, mode }))),
).flat();
const started = Date.now();
const worker = async () => {
  for (let job = jobs.shift(); job !== undefined; job = jobs.shift()) {
    const played = await playCaseCli(job.c, job.mode, {
      model: values.model,
      serverUrl,
      refusal: values.refusal as Refusal,
      catalog,
      tap: values.tap,
    });
    const score = scoreCase(job.c, played.calls, catalog);
    process.stdout.write(
      `${JSON.stringify({ case: job.c.id, mode: job.mode, refusal: values.refusal, pass: score.pass, failures: score.failures, ...played })}\n`,
    );
  }
};
await Promise.all(Array.from({ length: Number(values.concurrency) }, worker));
process.stderr.write(`total wall ${Date.now() - started} ms\n`);

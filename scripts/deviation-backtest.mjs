// The #587 Deviation classifier backtest. `pnpm deviation-backtest` prints the report from the committed
// extraction and labels and exits 0 whatever the numbers: a report, never a gate (ADR-0036).
// `extract` re-reads the window from gh and git; `label` runs the approved classifier on it.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { renderReport } from "./lib/deviation-backtest/report.mjs";
import { score } from "./lib/deviation-backtest/score.mjs";
import { EXTRACTION, labelsDir } from "./deviation-backtest/paths.mjs";

const USAGE = [
  "usage: pnpm deviation-backtest                 print the report",
  "       pnpm deviation-backtest extract         read the window from gh and git",
  "       pnpm deviation-backtest label [--model <id>] [--name <dir>] [--effort <level>] [--concurrency <n>]",
].join("\n");

/** One model's run as the report reads it, or undefined when that model has no label folder. */
function runOf(name, prs) {
  const dir = labelsDir(name);
  if (!existsSync(dir)) return undefined;
  const files = new Map(
    readdirSync(dir)
      .filter((file) => file.endsWith(".json"))
      .map((file) => JSON.parse(readFileSync(join(dir, file), "utf8")))
      .map((file) => [file.pr, file]),
  );
  const labelled = prs.filter(({ items }) => items.length > 0);
  const verdicts = new Map(
    labelled.flatMap(({ number }) => (files.get(number)?.verdicts ? [[number, files.get(number).verdicts]] : [])),
  );
  return {
    model: name,
    score: score(prs, verdicts),
    retried: labelled
      .filter(({ number }) => verdicts.has(number) && files.get(number).attempts.length > 1)
      .map(({ number }) => number),
    failed: labelled.filter(({ number }) => !verdicts.has(number)).map(({ number }) => number),
  };
}

/** The report from the committed extraction and labels: opus scored, sonnet indicative when present. */
function report() {
  const { prs } = JSON.parse(readFileSync(EXTRACTION, "utf8"));
  const sources = { "before-decisions": 0, stripped: 0, none: 0 };
  for (const { source } of prs) sources[source] += 1;
  const scored = runOf("opus", prs);
  if (scored === undefined) {
    throw new Error(`no opus labels under ${labelsDir("opus")}: run \`pnpm deviation-backtest label\``);
  }
  process.stdout.write(renderReport({ scored, indicative: runOf("sonnet", prs), sources }));
}

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    model: { type: "string" },
    name: { type: "string" },
    effort: { type: "string", default: "high" },
    concurrency: { type: "string", default: "4" },
  },
});
const [command] = positionals;
if (command === undefined) report();
else if (command === "extract") (await import("./deviation-backtest/extract.mjs")).extract();
else if (command === "label") {
  const { label } = await import("./deviation-backtest/label.mjs");
  await label({ ...values, concurrency: Number(values.concurrency) });
} else {
  process.stderr.write(`${USAGE}\n`);
  process.exitCode = 2;
}

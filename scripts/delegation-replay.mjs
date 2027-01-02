// The delegation reviewer's run on past PRs (#1012, ADR-0068). `pnpm delegation-replay` prints the report from the
// committed plan and answers and exits 0 whatever the numbers: Artem reads them. `plan` reads the PRs from gh;
// `run` asks the reviewer through `claude -p` on the subscription.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { rubricOf } from "./deviation-backtest/claude.mjs";
import { answersDir, PLAN, REVIEWER } from "./delegation-replay/paths.mjs";
import { renderReplay } from "./lib/delegation-replay/review.mjs";

const USAGE = [
  "usage: pnpm delegation-replay [--reviewer <blob>]          print the report",
  "       pnpm delegation-replay plan                         read the PRs and tickets from gh",
  "       pnpm delegation-replay run [--concurrency <n>] [--pr <n>]",
].join("\n");

/** The report of the reviewer with `blob`, by default the one in this checkout. */
function report(blob) {
  const dir = answersDir(blob);
  if (!existsSync(dir)) throw new Error(`no answers under ${dir}: run \`pnpm delegation-replay run\``);
  const records = readdirSync(dir).map((file) => JSON.parse(readFileSync(join(dir, file), "utf8")));
  const reviews = new Map(
    records
      .filter(({ review }) => review !== undefined)
      .map(({ pr, review }) => [pr, review])
      .toSorted(([a], [b]) => a - b),
  );
  const models = [...new Set(records.flatMap(({ attempts }) => attempts.map(({ model }) => model)))].join(", ");
  process.stdout.write(`# The delegation reviewer on past PRs (#1012)\n\n`);
  process.stdout.write(`Reviewer text \`${blob.slice(0, 8)}\`, model ${models}.\n\n`);
  process.stdout.write(renderReplay(JSON.parse(readFileSync(PLAN, "utf8")), reviews));
}

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    reviewer: { type: "string" },
    concurrency: { type: "string", default: "5" },
    pr: { type: "string" },
  },
});
const [command] = positionals;
if (command === undefined) report(values.reviewer ?? rubricOf(REVIEWER).blob);
else if (command === "plan") await (await import("./delegation-replay/plan.mjs")).writePlan();
else if (command === "run") {
  const { runPlan } = await import("./delegation-replay/run.mjs");
  await runPlan({ concurrency: Number(values.concurrency), only: values.pr && Number(values.pr) });
} else {
  process.stderr.write(`${USAGE}\n`);
  process.exitCode = 2;
}

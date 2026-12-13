// The live Deviation shadow on Artem's Mac (#599). `fetch` downloads and decrypts the CI job's labels into a
// folder outside the repository; without it, the report scores that folder against the exit rule of #590 and
// exits 0 whatever the numbers.
import { existsSync } from "node:fs";
import { parseArgs } from "node:util";
import { fetchLabels, inRepository } from "./deviation-shadow/fetch.mjs";
import { readLabels } from "./deviation-shadow/labels.mjs";
import { mergedPrs } from "./deviation-shadow/read.mjs";
import { shadowReport } from "./lib/deviation-shadow-report/report.mjs";

const IDENTITY_VARIABLE = "DEVIATION_SHADOW_AGE_IDENTITY";
const USAGE = [
  "usage: pnpm deviation-shadow --labels <dir>                              print the report",
  `       pnpm deviation-shadow fetch --labels <dir> [--identity <file>]    or ${IDENTITY_VARIABLE}`,
].join("\n");

/** Ends with `message` on stderr and the exit code of a wrong call. */
function refuse(message) {
  process.stderr.write(`${message}\n`);
  process.exitCode = 2;
}

/** `fetch`, once its folder and identity are named. */
function fetchInto(dir, identity) {
  if (identity === undefined) return refuse(USAGE);
  if (inRepository(dir)) return refuse(`labels never go into the repository: name a folder outside the repository`);
  return fetchLabels(dir, identity);
}

/** The report over the merged PRs and the label folder, which must be there: a mistyped one reads as unlabelled. */
function report(dir) {
  if (!existsSync(dir)) return refuse(`no labels folder at ${dir}`);
  const opus = readLabels(dir, "opus");
  const sonnet = readLabels(dir, "sonnet");
  return process.stdout.write(shadowReport({ prs: mergedPrs(), opus, sonnet, now: new Date() }));
}

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { labels: { type: "string" }, identity: { type: "string" } },
});
const command = positionals.join(" ");
if (values.labels === undefined || (command !== "" && command !== "fetch")) refuse(USAGE);
else if (command === "fetch") fetchInto(values.labels, values.identity ?? process.env[IDENTITY_VARIABLE]);
else report(values.labels);

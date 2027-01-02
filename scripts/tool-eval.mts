// `pnpm tool:eval`: the LLM tool-selection eval (#25, ADR-0008 "Checks that replace the cap"), the
// query-accuracy eval (#469), its detail cases (#660) and its journey cases (#975). Plays the cases in eval/tool-selection/
// against Claude in two modes and reports pass rates per tag, the query-accuracy, detail and journey scores
// and the run's cost. Run by hand: it calls the Claude API (it costs money) and needs a Content
// Server that serves only the Test library (`pnpm test-library:serve` prints one's URL). Never part
// of `pnpm check`.
//
//   ANTHROPIC_API_KEY=… CALIBRE_MCP_SERVER_URL=<the URL test-library:serve printed> \
//   pnpm tool:eval [--model <id>; else TOOL_EVAL_MODEL; else claude-haiku-5-5] [--mode all|deferred] [--suite selection|accuracy|detail|journeys]
//     [--case <id>]… [--server-ref <sha>] [--changed-since origin/main]
//
// The report goes to stdout, progress to stderr. With --changed-since, a change that leaves tools/list
// and the eval as they were (the change filter, path-filter.mts) skips the run before the API is called.
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import {
  isDetailFile,
  isJourneyFile,
  lintAccuracyCases,
  parseAccuracyCases,
  parseDetailCases,
  parseJourneyCases,
} from "./lib/tool-eval/accuracy-case.mjs";
import { liveAccuracy } from "./lib/tool-eval/accuracy-live.mjs";
import { resolveEvalModel } from "./lib/tool-eval/eval-model.mjs";
import { anthropicModel } from "./lib/tool-eval/anthropic-model.mjs";
import { datasetVersion, lintCases, parseCases, type CaseFile, type LintFinding } from "./lib/tool-eval/case.mjs";
import { PRICED_MODELS } from "./lib/tool-eval/cost.mjs";
import { changeNeedsEval } from "./lib/tool-eval/path-filter.mjs";
import { renderReport } from "./lib/tool-eval/report.mjs";
import { runToolEval, type Mode, type ToolEvalRequest } from "./lib/tool-eval/run.mjs";
import { withServerRoot } from "./lib/tool-eval/server-root.mjs";
import {
  connectServer,
  connectServerWith,
  modelVisible,
  servesOnlyTestLibrary,
} from "./lib/tool-eval/server-tools.mjs";
import { toolsListAt } from "./lib/tool-eval/tools-list-at.mjs";

const REPO_ROOT = join(import.meta.dirname, "..");
const EVAL_DIR = join("eval", "tool-selection");
const MODES: readonly Mode[] = ["all", "deferred"];
/** The tool-selection cases, the query-accuracy cases (#469), the detail cases (#660) and the journey cases (#975). */
const SUITES = ["selection", "accuracy", "detail", "journeys"] as const;
type Suite = (typeof SUITES)[number];

/** One progress line on stderr, rewritten after each case. */
const onProgress = (done: number, total: number) => process.stderr.write(`\r${done}/${total} cases`);

function fail(message: string): never {
  process.stderr.write(`tool-eval: ${message}\n`);
  process.exit(1);
}

/** The values of a repeatable option that are one of `known`, all of them when it is unset. */
function chosen<T extends string>(name: string, given: string[] | undefined, known: readonly T[]): T[] {
  const values = given ?? [...known];
  const unknown = values.filter((value) => !known.some((k) => k === value));
  if (unknown.length > 0) fail(`--${name} ${unknown.join(", ")}: use ${known.join(" or ")}`);
  return known.filter((value) => values.includes(value));
}

/** The run's options from the command line. */
function options() {
  const { values } = parseArgs({
    options: {
      model: { type: "string" },
      mode: { type: "string", multiple: true },
      suite: { type: "string", multiple: true },
      case: { type: "string", multiple: true },
      "server-ref": { type: "string" },
      "changed-since": { type: "string" },
    },
  });
  const model = resolveEvalModel(values.model, process.env);
  if (!PRICED_MODELS.includes(model)) {
    process.stderr.write(`tool-eval: no price for ${model}; the report shows tokens only\n`);
  }
  return {
    model,
    modes: chosen("mode", values.mode, MODES),
    suites: chosen<Suite>("suite", values.suite, SUITES),
    caseIds: values.case,
    serverRef: values["server-ref"],
    changedSince: values["changed-since"],
  };
}

/** Every case file under `folders`, by its path in the repository. */
function caseFiles(folders: readonly string[]): CaseFile[] {
  return folders.flatMap((folder) =>
    readdirSync(join(REPO_ROOT, EVAL_DIR, folder))
      .filter((name) => name.endsWith(".json"))
      .sort()
      .map((name) => join(EVAL_DIR, folder, name))
      .map((path) => ({ path, text: readFileSync(join(REPO_ROOT, path), "utf8") })),
  );
}

/** The files changed since `ref`, as a pull request sees them. */
function changedSince(ref: string): string[] {
  const out = execFileSync("git", ["diff", "--name-only", `${ref}...HEAD`], { cwd: REPO_ROOT, encoding: "utf8" });
  return out.split("\n").filter((line) => line !== "");
}

const failLint = (findings: readonly LintFinding[]): void => {
  if (findings.length > 0) fail(findings.map((f) => `${f.file} ${f.caseId ?? ""}: ${f.message}`).join("\n"));
};

/** The cases of each suite asked for, linted, narrowed to `--case` when given. */
function casesOf(suites: readonly Suite[], catalog: Parameters<typeof lintCases>[1], caseIds: string[] | undefined) {
  const keep = <T extends { id: string }>(all: T[]) =>
    caseIds === undefined ? all : all.filter((c) => caseIds.includes(c.id));
  const selectionFiles = suites.includes("selection") ? caseFiles(["cases", "holdout"]) : [];
  // detail.json and journeys.json are linted with the rest, so an id cannot repeat; each has its own dataset version
  const allAccuracyFiles = suites.some((suite) => suite !== "selection") ? caseFiles(["query-accuracy"]) : [];
  failLint([...lintCases(selectionFiles, catalog), ...lintAccuracyCases(allAccuracyFiles)]);
  const accuracyFiles = allAccuracyFiles.filter((file) => !isDetailFile(file.path) && !isJourneyFile(file.path));
  const detailFiles = allAccuracyFiles.filter((file) => isDetailFile(file.path));
  const journeyFiles = allAccuracyFiles.filter((file) => isJourneyFile(file.path));
  const accuracy = suites.includes("accuracy")
    ? { cases: keep(parseAccuracyCases(accuracyFiles)), datasetVersion: datasetVersion(accuracyFiles) }
    : undefined;
  const detail = suites.includes("detail")
    ? { cases: keep(parseDetailCases(detailFiles)), datasetVersion: datasetVersion(detailFiles) }
    : undefined;
  const journeys = suites.includes("journeys")
    ? { cases: keep(parseJourneyCases(journeyFiles)), datasetVersion: datasetVersion(journeyFiles) }
    : undefined;
  const version = datasetVersion(selectionFiles);
  return { cases: keep(parseCases(selectionFiles)), datasetVersion: version, accuracy, detail, journeys };
}

/** One run against the server started from `root`. */
async function runFrom(root: string, serverUrl: string, run: ReturnType<typeof options>): Promise<string> {
  const server = await connectServer(root, serverUrl);
  let gateOff: Awaited<ReturnType<typeof connectServer>> | undefined;
  try {
    // what a host shows the model: the Widget-only tools are never offered to it (#537)
    const catalog = modelVisible(server.catalog);
    const picked = casesOf(run.suites, catalog, run.caseIds);
    // the same server with the Write gate off, only for the cases that ask for it (#36)
    if (picked.cases.some((c) => c.writeGate === "off")) gateOff = await connectServerWith(root, serverUrl, {});
    const request: ToolEvalRequest = { ...picked, catalog, modes: run.modes, onProgress };
    const result = await runToolEval(
      {
        model: anthropicModel(run.model, server.alwaysLoaded),
        tools: server.runner,
        instructions: server.instructions,
        writesOff: gateOff && {
          catalog: modelVisible(gateOff.catalog),
          tools: gateOff.runner,
          instructions: gateOff.instructions,
        },
        accuracy: liveAccuracy(serverUrl, server.runner),
      },
      request,
    );
    process.stderr.write("\n");
    return renderReport(result);
  } finally {
    await Promise.all([server.close(), gateOff?.close()]);
  }
}

async function main(): Promise<void> {
  const run = options();
  const ref = run.changedSince;
  // before the Content Server or the API: a skipped run costs nothing
  if (
    ref !== undefined &&
    !(await changeNeedsEval({ files: changedSince(ref), toolsList: toolsListAt(REPO_ROOT, ref) }))
  ) {
    process.stdout.write(`skipped: no change to tools/list or the eval since ${ref}\n`);
    return;
  }
  const serverUrl = process.env["CALIBRE_MCP_SERVER_URL"];
  if (!serverUrl) fail("set CALIBRE_MCP_SERVER_URL to a Content Server serving only the Test library");
  const only = await servesOnlyTestLibrary(serverUrl);
  if (!only.ok) fail(`${serverUrl} serves ${JSON.stringify(only.serves)}; the eval runs on the Test library only`);
  // --server-ref: the server of another commit, against this checkout's runner and cases
  const report = await withServerRoot({ repoRoot: REPO_ROOT, serverRef: run.serverRef }, (root) =>
    runFrom(root, serverUrl, run),
  );
  process.stdout.write(report);
}

await main();

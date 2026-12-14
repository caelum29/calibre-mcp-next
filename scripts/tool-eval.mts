// `pnpm tool:eval`: the LLM tool-selection eval (#25, ADR-0008 "Checks that replace the cap"). Plays
// the cases in eval/tool-selection/ against Claude in two modes and reports pass rates per tag and the
// run's cost. Run by hand: it calls the Claude API (it costs money) and needs a Content Server that
// serves only the Test library (`pnpm test-library:serve` prints one's URL). Never part of `pnpm check`.
//
//   ANTHROPIC_API_KEY=… CALIBRE_MCP_SERVER_URL=<the URL test-library:serve printed> \
//   pnpm tool:eval [--model claude-opus-5-5] [--mode all|deferred] [--case <id>]… [--changed-since origin/main]
//
// The report goes to stdout, progress to stderr. With --changed-since, a change that leaves tools/list
// and the eval as they were (the change filter, path-filter.mts) skips the run before the API is called.
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { anthropicModel } from "./lib/tool-eval/anthropic-model.mjs";
import { datasetVersion, lintCases, parseCases, type CaseFile } from "./lib/tool-eval/case.mjs";
import { PRICED_MODELS } from "./lib/tool-eval/cost.mjs";
import { changeNeedsEval } from "./lib/tool-eval/path-filter.mjs";
import { renderReport } from "./lib/tool-eval/report.mjs";
import { runToolEval, type Mode } from "./lib/tool-eval/run.mjs";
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

/** One progress line on stderr, rewritten after each case. */
const onProgress = (done: number, total: number) => process.stderr.write(`\r${done}/${total} cases`);

function fail(message: string): never {
  process.stderr.write(`tool-eval: ${message}\n`);
  process.exit(1);
}

/** The run's options from the command line. */
function options() {
  const { values } = parseArgs({
    options: {
      model: { type: "string", default: "claude-opus-5-5" },
      mode: { type: "string", multiple: true },
      case: { type: "string", multiple: true },
      "changed-since": { type: "string" },
    },
  });
  const modes = values.mode ?? [...MODES];
  const unknown = modes.filter((mode) => !MODES.some((known) => known === mode));
  if (unknown.length > 0) fail(`--mode ${unknown.join(", ")}: use all or deferred`);
  if (!PRICED_MODELS.includes(values.model)) {
    process.stderr.write(`tool-eval: no price for ${values.model}; the report shows tokens only\n`);
  }
  return {
    model: values.model,
    modes: MODES.filter((mode) => modes.includes(mode)),
    caseIds: values.case,
    changedSince: values["changed-since"],
  };
}

/** Every case file, by its path in the repository. */
function caseFiles(): CaseFile[] {
  return ["cases", "holdout"].flatMap((folder) =>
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

async function main(): Promise<void> {
  const { model, modes, caseIds, changedSince: ref } = options();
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
  const files = caseFiles();
  const server = await connectServer(REPO_ROOT, serverUrl);
  let gateOff: Awaited<ReturnType<typeof connectServer>> | undefined;
  try {
    // what a host shows the model: the Widget-only tools are never offered to it (#537)
    const catalog = modelVisible(server.catalog);
    const findings = lintCases(files, catalog);
    if (findings.length > 0) fail(findings.map((f) => `${f.file} ${f.caseId ?? ""}: ${f.message}`).join("\n"));
    const all = parseCases(files);
    const cases = caseIds === undefined ? all : all.filter((c) => caseIds.includes(c.id));
    // the same server with the Write gate off, only for the cases that ask for it (#36)
    if (cases.some((c) => c.writeGate === "off")) gateOff = await connectServerWith(REPO_ROOT, serverUrl, {});
    const run = await runToolEval(
      {
        model: anthropicModel(model, server.alwaysLoaded),
        tools: server.runner,
        instructions: server.instructions,
        writesOff: gateOff && {
          catalog: modelVisible(gateOff.catalog),
          tools: gateOff.runner,
          instructions: gateOff.instructions,
        },
      },
      { cases, catalog, modes, datasetVersion: datasetVersion(files), onProgress },
    );
    process.stderr.write("\n");
    process.stdout.write(renderReport(run));
  } finally {
    await Promise.all([server.close(), gateOff?.close()]);
  }
}

await main();

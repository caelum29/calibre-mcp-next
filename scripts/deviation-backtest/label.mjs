// The #587 backtest's blind labelling: the approved classifier, once per PR in a fresh `claude -p` with no
// tools, no settings and no CLAUDE.md, reads only that PR's classifier input. A label file that holds
// verdicts is never run again, so each PR keeps the one scored answer it got.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseVerdicts } from "../lib/deviation-backtest/verdicts.mjs";
import { ask, rubricOf } from "./claude.mjs";
import { EXTRACTION, INPUTS, labelsDir, ROOT, RUBRIC, RUBRIC_COMMIT } from "./paths.mjs";

// a malformed answer is asked again, up to this many answers in all
const MAX_ATTEMPTS = 3;

/** The approved rubric's body and model, refused when the file changed since Artem approved it. */
function rubric() {
  try {
    execFileSync("git", ["diff", "--quiet", RUBRIC_COMMIT, "--", RUBRIC], { cwd: ROOT });
  } catch {
    throw new Error(
      `${RUBRIC} changed since ${RUBRIC_COMMIT}: a run on it is tuning, not the scored run (#587 decision 4)`,
    );
  }
  return rubricOf();
}

/** Asks until an answer parses, at most MAX_ATTEMPTS times, and returns the label file's content. */
async function labelPr(pr, run) {
  const input = readFileSync(join(INPUTS, `${pr.number}.md`), "utf8");
  const attempts = [];
  for (let i = 0; i < MAX_ATTEMPTS; i += 1) {
    const started = Date.now();
    const answer = await run.ask(input);
    const parsed = answer.error ? { problem: `claude failed: ${answer.error}` } : parseVerdicts(answer.text, pr.items);
    attempts.push({ problem: parsed.problem, model: answer.model, costUsd: answer.costUsd, ms: Date.now() - started });
    if (parsed.verdicts !== undefined) {
      return { ...run.meta, pr: pr.number, input: sha256(input), attempts, verdicts: parsed.verdicts };
    }
  }
  return { ...run.meta, pr: pr.number, input: sha256(input), attempts };
}

const sha256 = (text) => createHash("sha256").update(text).digest("hex");

/** Whether `file` already holds the PR's one answer. */
function labelled(file) {
  return existsSync(file) && JSON.parse(readFileSync(file, "utf8")).verdicts !== undefined;
}

/**
 * Labels every PR of the extraction that has an item and no answer yet, `concurrency` at a time, with the
 * rubric's model or `model`; the label files go under `labels/<name>/`.
 */
export async function label({ model, name, effort, concurrency }) {
  const { body, model: rubricModel, blob } = rubric();
  const resolved = model ?? rubricModel;
  const dir = labelsDir(name ?? resolved);
  mkdirSync(dir, { recursive: true });
  const systemPrompt = join(mkdtempSync(join(tmpdir(), "deviation-rubric-")), "rubric.md");
  writeFileSync(systemPrompt, body);
  const run = {
    meta: { rubric: blob, rubricCommit: RUBRIC_COMMIT, effort },
    ask: (input) => ask({ systemPrompt, model: resolved, effort, input }),
  };
  const { prs } = JSON.parse(readFileSync(EXTRACTION, "utf8"));
  const queue = prs.filter((pr) => pr.items.length > 0 && !labelled(join(dir, `${pr.number}.json`)));
  process.stderr.write(`${queue.length} PRs to label with ${resolved} (${effort})\n`);
  const worker = async () => {
    for (let pr = queue.shift(); pr !== undefined; pr = queue.shift()) {
      const file = await labelPr(pr, run);
      writeFileSync(join(dir, `${pr.number}.json`), `${JSON.stringify(file, undefined, 2)}\n`);
      const outcome = file.verdicts === undefined ? `no valid answer: ${file.attempts.at(-1).problem}` : "ok";
      process.stderr.write(`#${pr.number}: ${outcome} after ${file.attempts.length} answer(s)\n`);
    }
  };
  await Promise.all(Array.from({ length: concurrency }, worker));
}

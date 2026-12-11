// The #587 backtest's blind labelling: the approved classifier, once per PR in a fresh `claude -p` with no
// tools, no settings and no CLAUDE.md, reads only that PR's classifier input. A label file that holds
// verdicts is never run again, so each PR keeps the one scored answer it got.
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseVerdicts } from "../lib/deviation-backtest/verdicts.mjs";
import { EXTRACTION, INPUTS, labelsDir, ROOT, RUBRIC, RUBRIC_COMMIT } from "./paths.mjs";

// a malformed answer is asked again, up to this many answers in all
const MAX_ATTEMPTS = 3;
const TIMEOUT_MS = 15 * 60 * 1000;
const FRONTMATTER = /^---\n([\s\S]*?)\n---\n/;

/** The approved rubric's body and model, refused when the file changed since Artem approved it. */
function rubric() {
  try {
    execFileSync("git", ["diff", "--quiet", RUBRIC_COMMIT, "--", RUBRIC], { cwd: ROOT });
  } catch {
    throw new Error(
      `${RUBRIC} changed since ${RUBRIC_COMMIT}: a run on it is tuning, not the scored run (#587 decision 4)`,
    );
  }
  const text = readFileSync(RUBRIC, "utf8");
  const [frontmatter, fields] = FRONTMATTER.exec(text) ?? ["", ""];
  return {
    body: text.slice(frontmatter.length),
    model: /^model:\s*(\S+)$/m.exec(fields)?.[1],
    blob: execFileSync("git", ["hash-object", RUBRIC], { cwd: ROOT, encoding: "utf8" }).trim(),
  };
}

/** One `claude -p` answer: the result text and what the run reports about itself. */
function ask({ systemPrompt, model, effort, input }) {
  const args = [
    "-p",
    "--model",
    model,
    "--effort",
    effort,
    "--tools",
    "",
    "--setting-sources",
    "",
    "--strict-mcp-config",
    "--no-session-persistence",
    "--system-prompt-file",
    systemPrompt,
    "--output-format",
    "json",
  ];
  // an empty folder: nothing to discover there, no CLAUDE.md, no repository
  const cwd = mkdtempSync(join(tmpdir(), "deviation-classifier-"));
  return new Promise((resolve) => {
    const child = spawn("claude", args, { cwd, stdio: ["pipe", "pipe", "pipe"], timeout: TIMEOUT_MS });
    let stdout = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.on("close", (code) => resolve(answerOf(stdout, code)));
    child.stdin.end(input);
  });
}

/** The result event of a `--output-format json` run, or the reason there is none. */
function answerOf(stdout, code) {
  try {
    const events = JSON.parse(stdout);
    const init = events.find(({ type, subtype }) => type === "system" && subtype === "init");
    const result = events.find(({ type }) => type === "result");
    return { model: init?.model, text: result?.result ?? "", costUsd: result?.total_cost_usd, error: result?.is_error };
  } catch {
    return { text: "", error: `claude exited with ${code} and printed no JSON` };
  }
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

// The live Deviation shadow's CI entry point (#598): labels one PR's Deviation and Frozen-test items with
// the frozen classifier and writes the labels only encrypted, so nobody but Artem reads them before he decides.
// Its output says how many items it labelled, never what a label is; it ends green on a failed call.
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { ask, rubricOf } from "./deviation-backtest/claude.mjs";
import { RUBRIC_COMMIT } from "./deviation-backtest/paths.mjs";
import { parseDecisions } from "./lib/deviation-backtest/body.mjs";
import { classifierInput, filterDiff } from "./lib/deviation-backtest/input.mjs";
import { parseVerdicts } from "./lib/deviation-backtest/verdicts.mjs";
import { artifactName, authFailed, recipientProblem, rubricProblem, skipReason } from "./lib/deviation-shadow.mjs";

// opus is scored, sonnet indicative and never scored (#587 decision 8)
const MODELS = ["opus", "sonnet"];
const EFFORT = "high";
// a malformed answer is asked again, up to this many answers in all, as in the backtest
const MAX_ATTEMPTS = 3;
const SKIPPED = {
  "no-items": "no Deviation or Frozen-test exception item",
  decided: "Artem already decided an item, so the labels stay on the head before it",
};
const AUTH_ERROR =
  "claude failed to authenticate: renew the CLAUDE_CODE_OAUTH_TOKEN secret " +
  "(a token lasts one year; this one from 2026-12-12)";

const say = (line) => process.stdout.write(`${line}\n`);
// a GitHub annotation; the job still ends green, since a label never decides anything
const fail = (message) => say(`::error::${message}`);
const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 512 * 1024 * 1024 });
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** The PR's body and the two commits its diff runs between. */
function readPr(number) {
  const pr = JSON.parse(execFileSync("gh", ["api", `repos/{owner}/{repo}/pulls/${number}`], { encoding: "utf8" }));
  return { number, body: pr.body ?? "", base: pr.base.sha, head: pr.head.sha };
}

/** Makes sure git has `sha`, fetching the PR's head ref when it does not: objects only, nothing checked out. */
function ensureCommit(sha, number) {
  try {
    git("cat-file", "-e", `${sha}^{commit}`);
  } catch {
    git("fetch", "-q", "--no-tags", "origin", `pull/${number}/head`, sha);
  }
}

/** The classifier input of the PR: its items and its diff against the merge base, as the backtest built it. */
function inputOf(pr, items) {
  ensureCommit(pr.base, pr.number);
  ensureCommit(pr.head, pr.number);
  const plain = ["--no-color", "--no-ext-diff", "--no-textconv", "--src-prefix=a/", "--dst-prefix=b/"];
  // git, not the GitHub diff API, which refuses a diff over 20,000 lines
  return classifierInput(items, filterDiff(git("diff", ...plain, `${pr.base}...${pr.head}`)));
}

/** One model's label record: asks until an answer parses, or undefined when the token failed. */
async function labelWith(model, run) {
  const attempts = [];
  for (let i = 0; i < MAX_ATTEMPTS; i += 1) {
    const started = Date.now();
    const answer = await ask({ systemPrompt: run.systemPrompt, model, effort: EFFORT, input: run.input });
    if (authFailed(answer.stdout)) return undefined;
    const parsed = answer.error ? { problem: `claude failed: ${answer.error}` } : parseVerdicts(answer.text, run.items);
    attempts.push({ problem: parsed.problem, model: answer.model, costUsd: answer.costUsd, ms: Date.now() - started });
    if (parsed.verdicts !== undefined) return { ...run.meta(model), attempts, verdicts: parsed.verdicts };
  }
  return { ...run.meta(model), attempts, verdicts: null };
}

/** Labels the input with every model at once; undefined when the token failed. */
async function labelAll({ pr, rubric, items, input }) {
  const systemPrompt = join(mkdtempSync(join(tmpdir(), "deviation-rubric-")), "rubric.md");
  writeFileSync(systemPrompt, rubric.body);
  const meta = (model) => ({
    pr: pr.number,
    headSha: pr.head,
    rubric: RUBRIC_COMMIT,
    rubricBlob: rubric.blob,
    model,
    effort: EFFORT,
    labelledAt: new Date().toISOString(),
  });
  const records = await Promise.all(MODELS.map((model) => labelWith(model, { systemPrompt, input, items, meta })));
  return records.includes(undefined) ? undefined : records;
}

/**
 * Encrypts each record to `<out>/<model>.json.age` with age, the plaintext only on age's stdin; when age
 * refuses any of them, removes what it wrote and returns false, so no artifact is uploaded.
 */
function encryptAll(records, { out, recipient }) {
  // a recipients file: a post-quantum recipient is about 2,000 characters, kept whole but for a final newline
  const recipients = join(mkdtempSync(join(tmpdir(), "deviation-recipient-")), "recipients.txt");
  writeFileSync(recipients, `${recipient.replace(/\n$/, "")}\n`);
  const files = records.map(({ model }) => join(out, `${model}.json.age`));
  const sealed = records.every((record, i) => {
    const args = ["--encrypt", "-R", recipients, "-o", files[i]];
    const input = `${JSON.stringify(record, undefined, 2)}\n`;
    return spawnSync("age", args, { input, stdio: ["pipe", "ignore", "ignore"] }).status === 0;
  });
  if (!sealed) for (const file of files) rmSync(file, { force: true });
  return sealed;
}

/** Labels PR `number` unless a rule skips it, and writes the encrypted records to `out`. */
async function classify(number, { dryRun, parity, out }) {
  const rubric = rubricOf();
  const wrongRubric = rubricProblem(rubric.blob);
  if (wrongRubric !== undefined) {
    fail(wrongRubric);
    process.exitCode = 1;
    return;
  }
  const pr = readPr(number);
  const skip = skipReason(pr.body, { parity });
  if (skip !== undefined) return say(`skipped #${number}: ${SKIPPED[skip]}`);
  const recipient = process.env["DEVIATION_SHADOW_AGE_RECIPIENT"];
  const noRecipient = dryRun ? undefined : recipientProblem(recipient);
  if (noRecipient !== undefined) return fail(noRecipient);
  const items = parseDecisions(pr.body);
  const input = inputOf(pr, items);
  if (dryRun) {
    const sha = createHash("sha256").update(input).digest("hex");
    return say(`input sha256 ${sha}, ${Buffer.byteLength(input)} bytes`);
  }
  const records = await labelAll({ pr, rubric, items, input });
  if (records === undefined) return fail(AUTH_ERROR);
  for (const { model, attempts, verdicts } of records) {
    const answers = plural(attempts.length, "answer");
    say(
      verdicts === null
        ? `${model}: no valid answer after ${answers}`
        : `${model}: labelled ${plural(verdicts.length, "item")} after ${answers}`,
    );
  }
  mkdirSync(out, { recursive: true });
  if (!encryptAll(records, { out, recipient })) return fail("age refused to encrypt: no label is written");
  const name = artifactName({ pr: number, headSha: pr.head, parity });
  if (process.env["GITHUB_OUTPUT"]) appendFileSync(process.env["GITHUB_OUTPUT"], `artifact=${name}\n`);
  return say(`encrypted to ${name}`);
}

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    "dry-run": { type: "boolean", default: false },
    parity: { type: "boolean", default: false },
    out: { type: "string", default: join("reports", "deviation-shadow") },
  },
});
const number = Number(positionals[0]);
if (positionals.length !== 1 || !Number.isInteger(number) || number < 1) {
  process.stderr.write("usage: pnpm deviation-classify <pr> [--dry-run] [--parity] [--out <dir>]\n");
  process.exitCode = 2;
} else {
  await classify(number, { dryRun: values["dry-run"], parity: values.parity, out: values.out });
}

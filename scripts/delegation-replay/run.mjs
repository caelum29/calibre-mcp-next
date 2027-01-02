// The `run` command of the delegation reviewer's run on past PRs (#1012): one fresh `claude -p` per PR, with Read,
// Grep and Glob in an export of the commit from before Artem's first decision. The export has no git history, which
// would hold the answer. A PR that has an answer is not asked again.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ask, agentOf } from "../deviation-backtest/claude.mjs";
import { ROOT } from "../deviation-backtest/paths.mjs";
import { parseDecisions } from "../lib/deviation-backtest/body.mjs";
import { parseReview } from "../lib/delegation-replay/review.mjs";
import { answersDir, INPUTS, PLAN, REVIEWER } from "./paths.mjs";

// a malformed answer is asked again, up to this many answers in all
const MAX_ATTEMPTS = 3;
const EFFORT = "high";
const TOOLS = "Read,Grep,Glob";
// the same paths as in run-ticket's DELEGATED.md, so the reviewer reads what it would in a real ticket
const DIFFED = [".", ":!pnpm-lock.yaml", ":!test/fixtures/content-server"];
const PR_BODY = /<pr_body>\n([\s\S]*?)\n<\/pr_body>/;

const git = (...args) => execFileSync("git", args, { cwd: ROOT, encoding: "utf8", maxBuffer: 512 * 1024 * 1024 });

/** A folder with the files of `commit` and the PR's diff at the path its input names. */
function exportOf(commit) {
  const dir = mkdtempSync(join(tmpdir(), "delegation-replay-"));
  const archive = execFileSync("git", ["archive", commit], { cwd: ROOT, maxBuffer: 512 * 1024 * 1024 });
  execFileSync("tar", ["-x", "-C", dir], { input: archive });
  const plain = ["--no-color", "--no-ext-diff", "--no-textconv", "--src-prefix=a/", "--dst-prefix=b/"];
  mkdirSync(join(dir, "reports", "delegation"), { recursive: true });
  // three dots: against the merge base, so a later main adds nothing
  const diff = git("diff", ...plain, `origin/main...${commit}`, "--", ...DIFFED);
  writeFileSync(join(dir, "reports", "delegation", "pr.diff"), diff);
  return dir;
}

/** The reviewer's answer on one PR, with each attempt, for its answer file. */
async function reviewPr({ pr, commit }, reviewer) {
  const input = readFileSync(join(INPUTS, `${pr}.md`), "utf8");
  const ids = parseDecisions(PR_BODY.exec(input)[1]).map(({ id }) => id);
  const cwd = exportOf(commit);
  const record = { pr, commit, input: createHash("sha256").update(input).digest("hex"), effort: EFFORT, attempts: [] };
  try {
    while (record.review === undefined && record.attempts.length < MAX_ATTEMPTS) {
      const started = Date.now();
      const answer = await ask({ ...reviewer, effort: EFFORT, input, tools: TOOLS, cwd });
      const { review, problem } = answer.error ? { problem: answer.error } : parseReview(answer.text, ids);
      record.attempts.push({ problem, model: answer.model, seconds: Math.round((Date.now() - started) / 1000) });
      record.review = review;
      // a refused call (a usage limit, a login) fails the same way again
      if (answer.error) break;
    }
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
  return record;
}

/**
 * The environment without the variables that steer `claude`: a key would bill the API instead of the subscription,
 * and the ones a Claude session sets for its child processes would make the run depend on who started it.
 */
const plainEnvironment = () =>
  Object.fromEntries(
    Object.entries(process.env).filter(
      ([name]) => name === "CLAUDE_CODE_OAUTH_TOKEN" || !/^(?:ANTHROPIC|CLAUDE)/.test(name),
    ),
  );

const answered = (file) => existsSync(file) && JSON.parse(readFileSync(file, "utf8")).review !== undefined;

/** Asks the reviewer about every planned PR with no answer yet, `concurrency` at a time; `only` names one PR. */
export async function runPlan({ concurrency, only }) {
  const { body, model, blob } = agentOf(REVIEWER);
  const systemPrompt = join(mkdtempSync(join(tmpdir(), "delegation-reviewer-")), "reviewer.md");
  writeFileSync(systemPrompt, body);
  const env = plainEnvironment();
  const dir = answersDir(blob);
  mkdirSync(dir, { recursive: true });
  const { states } = JSON.parse(readFileSync(PLAN, "utf8"));
  const queue = states.filter(({ pr }) => (only === undefined || pr === only) && !answered(join(dir, `${pr}.json`)));
  if (queue.length > 0) git("fetch", "-q", "--no-tags", "origin", ...queue.map(({ pr }) => `pull/${pr}/head`));
  process.stderr.write(`${queue.length} PRs to review with ${model} (${EFFORT})\n`);
  const worker = async () => {
    for (let state = queue.shift(); state !== undefined; state = queue.shift()) {
      const record = await reviewPr(state, { systemPrompt, model, env });
      writeFileSync(join(dir, `${state.pr}.json`), `${JSON.stringify(record, undefined, 2)}\n`);
      const { problem, seconds } = record.attempts.at(-1);
      process.stderr.write(`#${state.pr}: ${problem ?? "answered"} after ${seconds} s\n`);
    }
  };
  await Promise.all(Array.from({ length: concurrency }, worker));
}

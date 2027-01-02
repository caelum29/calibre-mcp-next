// The `plan` command of the delegation reviewer's run on past PRs (#1012): reads the window's PRs and their tickets
// from gh, as they stood before Artem's first decision, and writes the plan and the reviewer's inputs.
// Deterministic: it calls no model.
import { execFile } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { ROOT } from "../deviation-backtest/paths.mjs";
import { planReplay } from "../lib/delegation-replay/plan.mjs";
import { INPUTS, PLAN, RED_LINE_RULES, RULES } from "./paths.mjs";

const WINDOW = { from: "2026-12-18T19:00:00Z", to: "2027-01-02T09:30:00Z" };
// listed by hand: whether a decision such as "raise it to 1200" took another option than the PR's is a judgement
const OTHERWISE = {
  747: ["D1"],
  766: ["D2", "D3", "D7"],
  771: ["D3", "D7"],
  801: ["D1"],
  877: ["D1", "D2"],
  880: ["D1"],
  882: ["D2"],
  887: ["D1"],
  1007: ["D1"],
};
const ORDINARY = 30;

const EDITS = "userContentEdits(first: 100) { totalCount nodes { editedAt diff } }";
const PR_QUERY = `query($n: Int!) { repository(owner: "caelum29", name: "calibre-mcp-next") { pullRequest(number: $n) {
  number body createdAt ${EDITS}
  commits(first: 100) { totalCount nodes { commit { oid committedDate } } }
  closingIssuesReferences(first: 10) { nodes { number } } } } }`;
const ISSUE_QUERY = `query($n: Int!) { repository(owner: "caelum29", name: "calibre-mcp-next") { issue(number: $n) {
  number title body createdAt ${EDITS}
  comments(first: 100) { totalCount nodes { body createdAt ${EDITS} } } } } }`;

const run = promisify(execFile);
const ghJson = async (args) =>
  JSON.parse((await run("gh", args, { cwd: ROOT, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })).stdout);

/** The repository's `field` that `query` asks for, for number `n`. */
async function ask(query, n, field) {
  const answer = await ghJson(["api", "graphql", "-f", `query=${query}`, "-F", `n=${n}`]);
  return answer.data.repository[field];
}

/** `items` through `read`, eight at a time, in order. */
async function inParallel(items, read) {
  const results = [];
  for (let i = 0; i < items.length; i += 8) results.push(...(await Promise.all(items.slice(i, i + 8).map(read))));
  return results;
}

/** All nodes of a connection, refused when GitHub holds more than the one page asked for. */
function allNodes({ totalCount, nodes }, what) {
  if (totalCount > nodes.length) throw new Error(`more ${what} than one page`);
  return nodes;
}

/** The versions of a text, oldest first, the current one last; GitHub lists the edits newest first. */
function versionsOf({ body, createdAt, userContentEdits }) {
  const edits = allNodes(userContentEdits, "edits").toReversed();
  if (edits.some(({ diff }) => diff === null)) throw new Error("an edit whose text was deleted");
  return edits.length === 0
    ? [{ at: createdAt, body }]
    : edits.map(({ editedAt, diff }) => ({ at: editedAt, body: diff }));
}

/** The text as it stood at `at`, or undefined when it was written later. */
const textAt = (node, at) => versionsOf(node).findLast((version) => Date.parse(version.at) <= Date.parse(at))?.body;

/** The issue with the comments it had at `at`, each in its wording of then. */
function ticketAt(issue, at) {
  const comments = allNodes(issue.comments, "comments").flatMap((comment) => textAt(comment, at) ?? []);
  return [
    `# #${issue.number} ${issue.title}`,
    textAt(issue, at),
    ...comments.map((text) => `## Comment\n\n${text}`),
  ].join("\n\n");
}

/** The part of `file` from `start` up to `end`. */
function partOf(file, start, end) {
  const text = readFileSync(file, "utf8");
  const [from, to] = [text.indexOf(start), text.indexOf(end)];
  if (from === -1 || to < from) throw new Error(`${file} has no part from "${start}" to "${end}"`);
  return text.slice(from, to).trim();
}

/**
 * The rules the reviewer reads in the ADRs, for the older checkouts that do not hold them. ADR-0069's _Context_ stays
 * out: it says what Artem chose on the replayed PRs.
 */
function rulesText(replayed) {
  const rules = [
    partOf(RULES, "## Decision", "## Consequences"),
    partOf(RED_LINE_RULES, "**RED lines.**", "**A PR that waits**"),
  ].join("\n\n");
  const named = replayed.find((pr) => new RegExp(String.raw`#${pr}\b`).test(rules));
  if (named !== undefined) throw new Error(`the rules name #${named}: check that they tell no past decision`);
  return rules;
}

/** The reviewer's user message on one PR, in the form `.claude/agents/delegation-reviewer.md` names. */
const inputOf = ({ tickets, body, rules }) =>
  [
    ["ticket", tickets.join("\n\n") || "The PR closes no issue."],
    ["pr_body", body],
    ["diff_file", "reports/delegation/pr.diff"],
    ["stop_list", rules],
  ]
    .map(([tag, text]) => `<${tag}>\n${text}\n</${tag}>\n`)
    .join("");

/** Writes the plan, and the input of each PR in it. */
export async function writePlan() {
  const search = `merged:${WINDOW.from}..${WINDOW.to}`;
  const listed = await ghJson([
    "pr",
    "list",
    "--state",
    "merged",
    "--limit",
    "500",
    "--search",
    search,
    "--json",
    "number",
  ]);
  const prs = await inParallel(listed, ({ number }) => ask(PR_QUERY, number, "pullRequest"));
  const histories = prs.map((pr) => ({
    number: pr.number,
    versions: versionsOf(pr),
    commits: allNodes(pr.commits, "commits").map(({ commit }) => ({ at: commit.committedDate, sha: commit.oid })),
  }));
  const plan = planReplay(histories, { otherwise: OTHERWISE, ordinary: ORDINARY });
  const closes = new Map(prs.map((pr) => [pr.number, pr.closingIssuesReferences.nodes.map(({ number }) => number)]));
  const rules = rulesText(plan.states.map(({ pr }) => pr));
  mkdirSync(INPUTS, { recursive: true });
  await inParallel(plan.states, async ({ pr, at, body }) => {
    const issues = await Promise.all(closes.get(pr).map((number) => ask(ISSUE_QUERY, number, "issue")));
    const tickets = issues.map((issue) => ticketAt(issue, at));
    writeFileSync(join(INPUTS, `${pr}.md`), inputOf({ tickets, body, rules }));
  });
  const states = plan.states.map(({ pr, at, commit }) => ({ pr, closes: closes.get(pr), at, commit }));
  mkdirSync(dirname(PLAN), { recursive: true });
  writeFileSync(PLAN, `${JSON.stringify({ window: WINDOW, prs: prs.length, ...plan, states }, undefined, 2)}\n`);
  process.stderr.write(`${plan.otherwise.length} + ${plan.ordinary.length} items in ${states.length} PRs: ${PLAN}\n`);
}

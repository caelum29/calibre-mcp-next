// The #587 backtest's extraction: for each PR of the triage window, from gh and git, its files, hard
// triggers, closing ticket's label and the two sections' items with Artem's decisions; and the classifier's
// input, which carries no decision. Deterministic: it reads, and calls no model.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { extractItems } from "../lib/deviation-backtest/body.mjs";
import { classifierInput, filterDiff } from "../lib/deviation-backtest/input.mjs";
import { hardTriggers } from "../lib/deviation-backtest/triggers.mjs";
import { EXTRACTION, INPUTS, ROOT } from "./paths.mjs";

const REPO = "caelum29/calibre-mcp-next";
// the triage window of #587: the 100 PRs `gh pr list --state merged --limit 100` gave on 2026-12-11
export const WINDOW = { first: 349, last: 586, mergedBy: "2026-12-11T10:10:59Z" };
const QUERY = `query($n: Int!) { repository(owner: "caelum29", name: "calibre-mcp-next") { pullRequest(number: $n) {
  number title mergedAt body baseRefOid headRefOid
  closingIssuesReferences(first: 10) { nodes { number labels(first: 20) { nodes { name } } } }
  userContentEdits(first: 100) { totalCount nodes { diff } } } } }`;

const run = (command, args) =>
  execFileSync(command, args, { cwd: ROOT, encoding: "utf8", maxBuffer: 512 * 1024 * 1024 });
const ghJson = (args) => JSON.parse(run("gh", args));
const git = (...args) => run("git", args);

/** The PR numbers of the window, ascending. */
function windowPrs() {
  const search = `merged:<=${WINDOW.mergedBy}`;
  const listed = ghJson([
    "pr",
    "list",
    "--repo",
    REPO,
    "--state",
    "merged",
    "--limit",
    "500",
    "--search",
    search,
    "--json",
    "number,mergedAt",
  ]);
  return listed
    .filter(({ number, mergedAt }) => number >= WINDOW.first && number <= WINDOW.last && mergedAt <= WINDOW.mergedBy)
    .map(({ number }) => number)
    .toSorted((a, b) => a - b);
}

/** The body's versions, oldest first, the final body last; GitHub lists the edits newest first. */
function versionsOf({ body, userContentEdits }) {
  if (userContentEdits.totalCount > userContentEdits.nodes.length) throw new Error("more body edits than one page");
  const versions = userContentEdits.nodes.toReversed().flatMap(({ diff }) => (diff === null ? [] : [diff]));
  return versions.at(-1) === body ? versions : [...versions, body];
}

/** The closing tickets' triage label: `hitl` wins over `afk`, `none` without either. */
function ticketOf({ closingIssuesReferences }) {
  const names = new Set(closingIssuesReferences.nodes.flatMap(({ labels }) => labels.nodes.map(({ name }) => name)));
  if (names.has("hitl")) return "hitl";
  return names.has("afk") ? "afk" : "none";
}

/** Makes sure git has `sha`, fetching the PR's head ref when it does not. */
function ensureCommit(sha, number) {
  try {
    git("cat-file", "-e", `${sha}^{commit}`);
  } catch {
    git("fetch", "-q", "origin", `pull/${number}/head`, sha);
  }
}

/** The PR's changed files and its diff, as GitHub shows them: the head against its merge base. */
function diffOf(pr) {
  ensureCommit(pr.baseRefOid, pr.number);
  ensureCommit(pr.headRefOid, pr.number);
  const range = `${pr.baseRefOid}...${pr.headRefOid}`;
  const plain = ["--no-color", "--no-ext-diff", "--src-prefix=a/", "--dst-prefix=b/"];
  // both sides of a rename count, so a file moved out of `.github/` still fires the trigger
  const files = git("diff", "--name-only", "--no-renames", range).split("\n").filter(Boolean);
  return { files, diff: git("diff", ...plain, range) };
}

/** One PR's record for the extraction, and its classifier input. */
function extractPr(number) {
  const pr = ghJson(["api", "graphql", "-f", `query=${QUERY}`, "-F", `n=${number}`]).data.repository.pullRequest;
  const { source, items } = extractItems(versionsOf(pr));
  const { files, diff } = diffOf(pr);
  const record = {
    number,
    title: pr.title,
    mergedAt: pr.mergedAt,
    base: pr.baseRefOid,
    head: pr.headRefOid,
    ticket: ticketOf(pr),
    closes: pr.closingIssuesReferences.nodes.map(({ number: issue }) => issue),
    triggers: hardTriggers(files, pr.body),
    source,
    files,
    items,
  };
  return { record, input: classifierInput(items, filterDiff(diff)) };
}

/** Writes the extraction and the classifier inputs of every PR in the window. */
export function extract() {
  mkdirSync(INPUTS, { recursive: true });
  const prs = [];
  for (const number of windowPrs()) {
    const { record, input } = extractPr(number);
    writeFileSync(join(INPUTS, `${number}.md`), input);
    prs.push(record);
    process.stderr.write(
      `#${number}: ${record.items.length} items, triggers ${record.triggers.join(", ") || "none"}\n`,
    );
  }
  writeFileSync(EXTRACTION, `${JSON.stringify({ window: WINDOW, prs }, undefined, 2)}\n`);
  process.stderr.write(`${prs.length} PRs written to ${EXTRACTION}\n`);
}

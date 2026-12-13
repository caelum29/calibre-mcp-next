// The merged PRs the live shadow's report scores (#599), from `gh`: each body's versions and changed paths.
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { WINDOW_DEADLINE, WINDOW_START } from "../lib/deviation-shadow-report/score.mjs";

const ROOT = join(import.meta.dirname, "..", "..");
const LIMIT = 500;
const QUERY = `query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) { pullRequest(number: $number) {
    body createdAt userContentEdits(first: 100) { totalCount nodes { editedAt diff } } } } }`;

const gh = (args) => execFileSync("gh", args, { cwd: ROOT, encoding: "utf8", maxBuffer: 512 * 1024 * 1024 });

/** The body's versions, oldest first, the final body last; GitHub lists the edits newest first. */
function versionsOf({ body, createdAt, userContentEdits }, mergedAt) {
  if (userContentEdits.totalCount > userContentEdits.nodes.length) throw new Error("more body edits than one page");
  const versions = userContentEdits.nodes
    .toReversed()
    .flatMap(({ editedAt, diff }) => (diff === null ? [] : [{ editedAt, body: diff }]));
  if (versions.length === 0) return [{ editedAt: createdAt, body }];
  return versions.at(-1).body === body ? versions : [...versions, { editedAt: mergedAt, body }];
}

/** One merged PR as the report reads it. */
function readPr({ number, mergedAt }) {
  const variables = ["-F", "owner={owner}", "-F", "name={repo}", "-F", `number=${number}`];
  const answer = JSON.parse(gh(["api", "graphql", "-f", `query=${QUERY}`, ...variables]));
  // both sides of a rename, so a file moved out of `.github/` still fires the trigger
  const paths = gh([
    "api",
    "--paginate",
    `repos/{owner}/{repo}/pulls/${number}/files`,
    "--jq",
    ".[] | .filename, .previous_filename // empty",
  ]);
  const versions = versionsOf(answer.data.repository.pullRequest, mergedAt);
  return { number, mergedAt, versions, files: paths.split("\n").filter(Boolean) };
}

/** Every PR merged inside the window at its longest, so a later run does not grow without end. */
export function mergedPrs() {
  const search = `merged:${WINDOW_START}..${WINDOW_DEADLINE}`;
  const args = ["pr", "list", "--state", "merged", "--search", search, "--limit", String(LIMIT)];
  const listed = JSON.parse(gh([...args, "--json", "number,mergedAt"]));
  if (listed.length === LIMIT) {
    throw new Error(`${LIMIT} merged PRs or more: raise the limit in ${import.meta.filename}`);
  }
  return listed.map(readPr);
}

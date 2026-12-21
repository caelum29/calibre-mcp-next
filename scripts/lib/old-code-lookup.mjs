// Reads the issues a PR body closes through `gh` and checks the body's Old code verdicts against them
// (#314). A failed read is a value: CI fails on it, a local run skips the check.
import { readFileSync } from "node:fs";
import { gh } from "./gh-json.mjs";
import { checkOldCode, closedIssueNumbers } from "./old-code-check.mjs";

const PACKAGE = new URL("../../package.json", import.meta.url);

/** This repository as `owner/repo`, from package.json, so the check needs no git remote. */
export function repositoryName() {
  const { repository } = JSON.parse(readFileSync(PACKAGE, "utf8"));
  return /github\.com\/([^/]+\/[^/]+?)(?:\.git)?$/.exec(repository.url)[1];
}

/** `{ problems }` of the Old code check of `body`, or `{ failed }` when `gh` could not read an issue. */
export function checkClosedOldCode(body) {
  const repository = repositoryName();
  const issues = [];
  for (const number of closedIssueNumbers(body, repository)) {
    const found = gh(["api", `repos/${repository}/issues/${number}`]);
    // the unread issue may name old paths, so the rest would be a partial check
    if ("failed" in found) return { failed: `cannot read #${number}: ${found.failed}` };
    issues.push({ number, body: found.value.body ?? "" });
  }
  const result = checkOldCode(body, issues);
  return { problems: result.ok ? [] : result.problems };
}

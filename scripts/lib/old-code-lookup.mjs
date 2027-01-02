// Reads the issues a PR body closes through `gh`, for the checks that need them: the Old code verdicts
// (#314) and the hand check of an `app-check` issue (#759). A failed read is a value each check answers.
import { readFileSync } from "node:fs";
import { gh } from "./gh-json.mjs";
import { checkOldCode, closedIssueNumbers } from "./old-code-check.mjs";
import { maskCode, removeComments } from "./pr-body-check.mjs";

const PACKAGE = new URL("../../package.json", import.meta.url);

/** This repository as `owner/repo`, from package.json, so a check needs no git remote. */
export function repositoryName() {
  const { repository } = JSON.parse(readFileSync(PACKAGE, "utf8"));
  return /github\.com\/([^/]+\/[^/]+?)(?:\.git)?$/.exec(repository.url)[1];
}

/**
 * The issues of this repository `body` closes, as `gh` gives them, up to the first it cannot read;
 * `failed` then says which and why. One named only in code or in a comment, which GitHub does not close, is
 * `quoted`. `cwd` is where `gh` runs, else the current directory.
 */
export function closedIssues(body, cwd) {
  const repository = repositoryName();
  const issues = [];
  const shown = closedIssueNumbers(maskCode(removeComments(body.replaceAll("\r\n", "\n"))), repository);
  for (const number of closedIssueNumbers(body, repository)) {
    const found = gh(["api", `repos/${repository}/issues/${number}`], cwd);
    if ("failed" in found) return { issues, failed: `cannot read #${number}: ${found.failed}` };
    issues.push({ ...found.value, number, quoted: !shown.includes(number) });
  }
  return { issues };
}

/** `{ problems }` of the Old code check of `body`, or `{ failed }` when `gh` could not read an issue. */
export function checkClosedOldCode(body) {
  const { issues, failed } = closedIssues(body);
  // the unread issue may name old paths, so the rest would be a partial check
  if (failed !== undefined) return { failed };
  const result = checkOldCode(
    body,
    issues.map(({ number, body: text }) => ({ number, body: text ?? "" })),
  );
  return { problems: result.ok ? [] : result.problems };
}

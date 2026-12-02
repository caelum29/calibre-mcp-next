// A porting ticket lists the Old server's paths under `### Old code`, and nothing made its PR say what it
// did with each: PR #310 closed #24 with new minimal widgets and without `calibre_open_book` (#314).
import { closingReferences, listItems, proseOf, sectionLines } from "./pr-body-check.mjs";

const ISSUE_SECTION = /^###[ \t]+old code[ \t]*$/im;
const PR_SECTION = /^##[ \t]+old code[ \t]*$/im;
const ANY_HEADING = /^#{1,6}[ \t]/m;
const BACKTICKED = /`([^`\n]+)`/g;
// a `/`, and a `/` or a file extension at the end: `caelum29/calibre-mcp` and `mode=fts` are no paths
const OLD_PATH = /\/(?:.*\.[a-z]\w*)?$/i;
const BULLET = /^`([^`]+)`(.*)$/s;
const VERDICT = /^:\s*(?:ported as is\.?[ \t]*(?:\n|$)|(?:ported with changes|rewritten|not ported):\s*\S)/i;
const COMMENT = /<!--[\s\S]*?-->/g;

const VERDICTS =
  "`ported as is`, `ported with changes: <reason>`, `rewritten: <reason>` or `not ported: <reason or #N>`";

/** The numbers of the issues of `repository` (`owner/repo`) that `body` closes, in its order. */
export function closedIssueNumbers(body, repository) {
  const own = closingReferences(body).closed.flatMap((ref) => {
    const [repo, number] = ref.split("#");
    return repo === "" || repo.toLowerCase() === repository.toLowerCase() ? [Number(number)] : [];
  });
  return [...new Set(own)];
}

/** The old paths an issue's `### Old code` section names in backticks, up to the next heading. */
function oldPaths(issueBody) {
  const text = proseOf(issueBody).replaceAll(COMMENT, "");
  const found = ISSUE_SECTION.exec(text);
  if (found === null) return [];
  const [section] = text.slice(found.index + found[0].length).split(ANY_HEADING);
  return [...section.matchAll(BACKTICKED)].flatMap(([, code]) => (OLD_PATH.test(code) ? [code] : []));
}

/** A list item up to its first unindented line after the bullet, which is a paragraph below the list. */
function withoutParagraphBelow({ bullet, text }) {
  const rest = text.split("\n").slice(1);
  const end = rest.findIndex((line) => !/^\s/.test(line));
  return [bullet, ...rest.slice(0, end === -1 ? undefined : end)].join("\n");
}

/** What follows the path in each top-level bullet of `## Old code` that starts with one, by path. */
function verdictsByPath(text) {
  const verdicts = new Map();
  for (const item of listItems(sectionLines(text, PR_SECTION))) {
    const bullet = BULLET.exec(withoutParagraphBelow(item));
    if (bullet !== null) verdicts.set(bullet[1], [...(verdicts.get(bullet[1]) ?? []), bullet[2]]);
  }
  return verdicts;
}

const missingSectionAdvice = (refs, paths) =>
  `\`## Old code\` is missing: this body closes ${refs}, whose \`### Old code\` section names old paths, so add the section with one bullet for each of ${paths.map((path) => `\`${path}\``).join(", ")}, as \`- \`<path>\`: <verdict>\`, the verdict one of ${VERDICTS}.`;

const missingBulletAdvice = (path) =>
  `\`## Old code\` has no bullet for \`${path}\`: add \`- \`${path}\`: <verdict>\`, the verdict one of ${VERDICTS}.`;

const verdictAdvice = (path) =>
  `\`## Old code\` bullet for \`${path}\` has no valid verdict: after \`${path}\` and a colon write ${VERDICTS}.`;

/** What the bullets of one old path lack: a bullet, or a valid verdict on one of them. */
function pathProblems(path, verdicts = []) {
  if (verdicts.length === 0) return [missingBulletAdvice(path)];
  return verdicts.every((verdict) => VERDICT.test(verdict)) ? [] : [verdictAdvice(path)];
}

/**
 * Checks that `body` gives each old path of the closed issues' `### Old code` sections one bullet with a
 * verdict under `## Old code`.
 */
export function checkOldCode(body, issues) {
  const porting = issues.filter((issue) => oldPaths(issue.body).length > 0);
  if (porting.length === 0) return { ok: true };
  const paths = [...new Set(porting.flatMap((issue) => oldPaths(issue.body)))];
  const text = proseOf(body);
  if (!PR_SECTION.test(text)) {
    const refs = porting.map(({ number }) => `#${number}`).join(", ");
    return { ok: false, problems: [missingSectionAdvice(refs, paths)] };
  }
  const verdicts = verdictsByPath(text);
  const problems = paths.flatMap((path) => pathProblems(path, verdicts.get(path)));
  return problems.length === 0 ? { ok: true } : { ok: false, problems };
}

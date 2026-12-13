// `pnpm metrics` (#541): SZZ over parsed commits and blame results, and the Deviation counts of PR bodies.
// A fix's origin is the commit that wrote the lines the fix deleted or changed. No git or gh in here.
import { DEVIATIONS, NONE, NONE_FIRST, proseOf, sectionLines, sectionListItems } from "./pr-body-check.mjs";

const TYPES = new Set("build chore ci docs feat fix perf refactor revert style test".split(" "));
const CONVENTIONAL = /^(\w+)(?:\(([^)]*)\))?!?: /;
// a merge commit from before squash merges names its type only in the branch it came from
const MERGED_BRANCH = /^Merge pull request #\d+ from [^/\s]+\/([^/\s]+)\//;
const PR_NUMBER = /^Merge pull request #(\d+)\b|\(#(\d+)\)$/;
// documentation and Nest wiring lists change with every feature, so their lines name no origin
const UNBLAMED = /\.md$|\.module\.ts$/;
const OLD_SIDE = /^@@ -(\d+)(?:,(\d+))? /gm;
const HOUR = 3_600_000;
const HOTSPOT_FIXES = 2;

/** The type and scope of a commit subject; `other` when it names no Conventional Commit type. */
export function classifySubject(subject) {
  const named = CONVENTIONAL.exec(subject);
  const type = named?.[1] ?? MERGED_BRANCH.exec(subject)?.[1];
  if (!TYPES.has(type)) return { type: "other", scope: null };
  return { type, scope: named?.[2] ?? null };
}

/** The PR of a squash subject (`… (#N)`) or of an older merge commit; null when the subject names none. */
export function pullRequestNumber(subject) {
  const found = PR_NUMBER.exec(subject);
  return found === null ? null : Number(found[1] ?? found[2]);
}

/** The lines a `git diff -U0` deletes or changes, by their old numbers, outside `*.md` and `*.module.ts`. */
export function changedRanges(diff) {
  return diff.split(/^diff --git /m).flatMap((section) => {
    // only the header: a removed line that starts with `-- a/` also reads `--- a/`
    const file = /^--- a\/([^\t\n]*)/m.exec(section.split(/^@@ /m)[0])?.[1];
    if (file === undefined || UNBLAMED.test(file)) return [];
    // a count of 0 is a hunk that only adds: it has no old line to blame
    return [...section.matchAll(OLD_SIDE)].flatMap(([, start, count = "1"]) =>
      count === "0" ? [] : [{ file, start: Number(start), count: Number(count) }],
    );
  });
}

/** Adds to `counts` the lines each commit wrote in one `git blame --line-porcelain` output. */
export function addBlame(counts, porcelain) {
  for (const [, sha] of porcelain.matchAll(/^([0-9a-f]{40}) \d+ \d+/gm)) counts[sha] = (counts[sha] ?? 0) + 1;
  return counts;
}

const typeOf = (commit) => classifySubject(commit.subject).type;
const isFix = (commit) => typeOf(commit) === "fix";
const isFeature = (type) => type === "feat" || type === "refactor";

/** The origin of one fix from its blame counts, or null when it has no blamed line. */
function linkOf(counts, commits) {
  // newest first, so a tie goes to the commit that touched those lines last
  const blamed = commits.filter((commit) => commit.sha in counts);
  if (blamed.length === 0) return null;
  const top = blamed.reduce((best, commit) => (counts[commit.sha] > counts[best.sha] ? commit : best));
  return {
    origin: { sha: top.sha, subject: top.subject, type: typeOf(top) },
    blamed: counts[top.sha],
    total: Object.values(counts).reduce((sum, lines) => sum + lines, 0),
    originDate: top.date,
  };
}

function fixRow({ sha, subject, date }, link) {
  if (link === null) return { sha, subject, date, origin: null, blamed: 0, total: 0, lagHours: null };
  const { origin, blamed, total } = link;
  return {
    sha,
    subject,
    date,
    origin,
    blamed,
    total,
    lagHours: (Date.parse(date) - Date.parse(link.originDate)) / HOUR,
  };
}

function median(sorted) {
  const middle = (sorted.length - 1) / 2;
  return (sorted[Math.floor(middle)] + sorted[Math.ceil(middle)]) / 2;
}

function lagOf(linked) {
  const hours = linked.map((fix) => fix.lagHours).toSorted((a, b) => a - b);
  return {
    medianHours: hours.length === 0 ? null : median(hours),
    withinHour: hours.filter((lag) => lag <= 1).length,
    afterFourDays: hours.filter((lag) => lag >= 96).length,
    maxDays: hours.length === 0 ? null : hours.at(-1) / 24,
  };
}

function summaryOf(fixes, features) {
  const linked = fixes.filter((fix) => fix.origin !== null);
  const notFix = linked.filter((fix) => fix.origin.type !== "fix");
  const origins = [...new Map(notFix.map((fix) => [fix.origin.sha, fix.origin])).values()];
  const originTypes = {};
  for (const { origin } of notFix) originTypes[origin.type] = (originTypes[origin.type] ?? 0) + 1;
  const featureShas = new Set(features.map((commit) => commit.sha));
  return {
    fixes: fixes.length,
    noOrigin: fixes.length - linked.length,
    withOrigin: linked.length,
    originTypes,
    fixOfFix: linked
      .filter((fix) => fix.origin.type === "fix")
      .map((fix) => ({ fix: fix.sha, origin: fix.origin.sha })),
    featureCommits: features.length,
    featureOrigins: origins.filter((origin) => featureShas.has(origin.sha)).length,
    otherOrigins: origins.filter((origin) => !isFeature(origin.type)),
    lag: lagOf(linked),
  };
}

/** The ISO week of an instant, in UTC: the week belongs to the year of its Thursday. */
function isoWeek(date) {
  const day = new Date(date);
  day.setUTCHours(0, 0, 0, 0);
  day.setUTCDate(day.getUTCDate() + 4 - (day.getUTCDay() || 7));
  const week = Math.ceil(((day - Date.UTC(day.getUTCFullYear(), 0, 1)) / (24 * HOUR) + 1) / 7);
  return `${day.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

/** One row per ISO week of `items`, oldest first: `zero`, with `add` called once per item. */
function byWeek(items, zero, add) {
  const rows = new Map();
  for (const item of items) {
    const week = isoWeek(item.date);
    if (!rows.has(week)) rows.set(week, { week, ...zero });
    add(rows.get(week), item);
  }
  return [...rows.values()].toSorted((a, b) => a.week.localeCompare(b.week));
}

function weeksOf(fixes, features) {
  const items = [
    ...fixes.filter((fix) => fix.origin !== null).map(({ date }) => ({ date, column: "fixes" })),
    ...features.map(({ date }) => ({ date, column: "features" })),
  ];
  return byWeek(items, { fixes: 0, features: 0 }, (row, { column }) => row[column]++);
}

const fixCount = (spot) => spot.fixes + spot.fixesOfFix;

/** The origins with two or more fixes; a fix of a fix counts for the origin of the first fix. */
function hotspotsOf(fixes, links) {
  const spots = new Map();
  for (const fix of fixes.filter((row) => row.origin !== null)) {
    let { origin } = fix;
    // an earlier fix with no origin of its own stays the origin, and this one is still a fix of a fix
    const chained = origin.type === "fix";
    while (origin.type === "fix" && links.get(origin.sha)) ({ origin } = links.get(origin.sha));
    const spot = spots.get(origin.sha) ?? { sha: origin.sha, subject: origin.subject, fixes: 0, fixesOfFix: 0 };
    spots.set(origin.sha, spot);
    spot[chained ? "fixesOfFix" : "fixes"]++;
  }
  return [...spots.values()]
    .filter((spot) => fixCount(spot) >= HOTSPOT_FIXES)
    .toSorted((a, b) => fixCount(b) - fixCount(a));
}

const isFrom = (since) => (commit) => since === undefined || new Date(commit.date) >= since;

/** The escaped-defect report: `commits` newest first, the fixes and features of `since` on. */
export function analyze({ commits, blames, since }) {
  const links = new Map(commits.filter(isFix).map((fix) => [fix.sha, linkOf(blames[fix.sha] ?? {}, commits)]));
  const window = commits.filter(isFrom(since));
  const fixes = window.filter(isFix).map((fix) => fixRow(fix, links.get(fix.sha)));
  const features = window.filter((commit) => isFeature(typeOf(commit)) && commit.files.length > 0);
  return {
    summary: summaryOf(fixes, features),
    weeks: weeksOf(fixes, features),
    fixes,
    hotspots: hotspotsOf(fixes, links),
  };
}

/** The entries of a PR body's `## Deviations` other than `none`; null when it has no section. */
export function deviationCount(body) {
  const text = proseOf(body ?? "");
  // the entries `merge-ready` asks Artem to decide (pr-merge-check.mjs)
  const entries = sectionListItems(text, DEVIATIONS).filter((item) => !NONE.test(item.text.trim()));
  if (entries.length > 0) return entries.length;
  return NONE_FIRST.test(sectionLines(text, DEVIATIONS)[0]?.trim() ?? "") ? 0 : null;
}

/** Deviations per ISO week of the merged PRs behind `commits`; `bodies` maps a PR number to its body. */
export function deviationsByWeek({ commits, bodies, since }) {
  const window = commits.filter(isFrom(since));
  const merged = window
    .map(({ date, subject }) => ({ date, number: pullRequestNumber(subject) }))
    .filter(({ number }) => bodies.has(number));
  const weeks = byWeek(merged, { prs: 0, deviations: 0, noSection: 0 }, (row, { number }) => {
    const count = deviationCount(bodies.get(number));
    row.prs++;
    row.deviations += count ?? 0;
    row.noSection += count === null ? 1 : 0;
  });
  return { weeks, noPr: window.length - merged.length };
}

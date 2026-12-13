// The Markdown form of the `pnpm metrics` report (#541): what Artem reads, and posts on an issue.

// each limit of SZZ on one line, so a reader weighs a row before acting on it
export const LIMITS = [
  "Blame names the last commit that touched a line, so a refactor that moved code takes the blame for it.",
  "A fix that only adds lines has no origin.",
];

const short = (sha) => `\`${sha.slice(0, 8)}\``;
const cell = (text) => text.replaceAll("|", String.raw`\|`);
const commit = ({ sha, subject }) => `${short(sha)} ${cell(subject)}`;
const table = (header, rows) => [
  `| ${header.join(" | ")} |`,
  `|${"---|".repeat(header.length)}`,
  ...rows.map((row) => `| ${row.join(" | ")} |`),
];
const rounded = (value) => (value === null ? "-" : String(Math.round(value)));

function originsCell({ withOrigin, originTypes, fixOfFix }) {
  const types = Object.entries(originTypes)
    .toSorted(([, a], [, b]) => b - a)
    .map(([type, count]) => `${count} ${type}`);
  return `${withOrigin - fixOfFix.length}${types.length === 0 ? "" : ` (${types.join(", ")})`}`;
}

function summaryRows(summary) {
  const { fixOfFix, featureCommits, featureOrigins, otherOrigins, lag } = summary;
  const chains = fixOfFix.map(({ fix, origin }) => `${short(fix)} ← ${short(origin)}`);
  const share = featureCommits === 0 ? "" : ` (${Math.round((100 * featureOrigins) / featureCommits)}%)`;
  return [
    ["`fix:` commits", summary.fixes],
    ["no `src/` line deleted or changed, so no origin", summary.noOrigin],
    ["product fixes with an origin", summary.withOrigin],
    ["origin is not a `fix:`", originsCell(summary)],
    [
      "origin is another `fix:` (fix of a fix)",
      `${fixOfFix.length}${chains.length === 0 ? "" : `: ${chains.join(", ")}`}`,
    ],
    ["`feat:`/`refactor:` commits changing `src/`", featureCommits],
    ["of those, the origin of at least one later fix", `${featureOrigins}${share}`],
    ["origins that are no `feat:`, `refactor:` or `fix:`", otherOrigins.map(commit).join(", ") || "none"],
    [
      "hours from origin to fix",
      `median ${rounded(lag.medianHours)}; ${lag.withinHour} within 1 h; ${lag.afterFourDays} after 4 days or more; longest ${rounded(lag.maxDays)} days`,
    ],
  ];
}

const fixRow = (fix) =>
  fix.origin === null
    ? [commit(fix), "no origin", "-", "-"]
    : [commit(fix), commit(fix.origin), `${fix.blamed}/${fix.total}`, rounded(fix.lagHours)];

function deviationLines({ weeks, noPr }) {
  return [
    ...table(
      ["ISO week", "merged PRs", "Deviations", "PRs with no section"],
      weeks.map((row) => [row.week, row.prs, row.deviations, row.noSection]),
    ),
    "",
    `Commits that name no merged PR, left out of this table: ${noPr}.`,
  ];
}

/** The report as Markdown; `range` names the history it covers. */
export function markdownReport({ range, summary, weeks, fixes, hotspots, deviations }) {
  return [
    "# Escaped defects (SZZ) and Deviations",
    "",
    `${range}. ISO weeks are in UTC.`,
    "",
    ...LIMITS.map((limit) => `- ${limit}`),
    "",
    ...table(["", ""], summaryRows(summary)),
    "",
    "## Per ISO week",
    "",
    ...table(
      ["ISO week", "fixes with an origin", "`feat:`/`refactor:` commits changing `src/`"],
      weeks.map((row) => [row.week, row.fixes, row.features]),
    ),
    "",
    "## Fixes",
    "",
    ...table(["fix", "origin", "lines blamed", "lag (h)"], fixes.map(fixRow)),
    "",
    "## Hotspots (origins with two or more fixes)",
    "",
    ...table(
      ["origin", "fixes", "fixes of a fix"],
      hotspots.map((spot) => [commit(spot), spot.fixes, spot.fixesOfFix]),
    ),
    "",
    "## Deviations per merged PR",
    "",
    ...deviationLines(deviations),
    "",
  ].join("\n");
}

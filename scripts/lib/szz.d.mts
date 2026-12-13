// Types for szz.mjs, so the TypeScript tests can import it without allowJs.

/** A first-parent commit; `files` are the paths under src/ it changes against its first parent. */
export interface Commit {
  sha: string;
  subject: string;
  date: string;
  files: string[];
}

/** For each fix commit, the lines of its deleted and changed src/ lines that each commit wrote. */
export type Blames = Record<string, Record<string, number>>;

export interface Origin {
  sha: string;
  subject: string;
  type: string;
}

/** One fix: `origin` is null when it deleted or changed no blamed line. */
export interface Fix {
  sha: string;
  subject: string;
  date: string;
  origin: Origin | null;
  blamed: number;
  total: number;
  lagHours: number | null;
}

export interface Hotspot {
  sha: string;
  subject: string;
  fixes: number;
  fixesOfFix: number;
}

export interface Report {
  summary: {
    fixes: number;
    noOrigin: number;
    withOrigin: number;
    originTypes: Record<string, number>;
    fixOfFix: { fix: string; origin: string }[];
    featureCommits: number;
    featureOrigins: number;
    otherOrigins: Origin[];
    lag: { medianHours: number | null; withinHour: number; afterFourDays: number; maxDays: number | null };
  };
  weeks: { week: string; fixes: number; features: number }[];
  fixes: Fix[];
  hotspots: Hotspot[];
}

/** The type and scope of a commit subject; `other` when it names no Conventional Commit type. */
export function classifySubject(subject: string): { type: string; scope: string | null };

/** The lines a `git diff -U0` deletes or changes, by their old numbers, outside `*.md` and `*.module.ts`. */
export function changedRanges(diff: string): { file: string; start: number; count: number }[];

/** The escaped-defect report: `commits` newest first, the fixes of `since` on. */
export function analyze(input: { commits: Commit[]; blames: Blames; since?: Date | undefined }): Report;

/** The entries of a PR body's `## Deviations` other than `none`; null when it has no section. */
export function deviationCount(body: string | null): number | null;

/** Merged PRs per ISO week; `noSection` counts the bodies without `## Deviations`, `noPr` the commits left out. */
export interface DeviationWeeks {
  weeks: { week: string; prs: number; deviations: number; noSection: number }[];
  noPr: number;
}

/** The PR of a squash subject (`… (#N)`) or of an older merge commit; null when the subject names none. */
export function pullRequestNumber(subject: string): number | null;

/** Adds to `counts` the lines each commit wrote in one `git blame --line-porcelain` output. */
export function addBlame(counts: Record<string, number>, porcelain: string): Record<string, number>;

/** Deviations per ISO week of the merged PRs behind `commits`; `bodies` maps a PR number to its body. */
export function deviationsByWeek(input: {
  commits: Commit[];
  bodies: Map<number, string>;
  since?: Date | undefined;
}): DeviationWeeks;

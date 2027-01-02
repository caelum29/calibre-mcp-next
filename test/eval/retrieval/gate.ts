// The eval gate: a ranking against the Old server's Baseline, tier by tier. A tier that did not run never
// counts as passed, and a Baseline that lost a list or was frozen on other queries is not compared.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

import { goldenSetHash, loadCorpus, loadQueries, type GoldenQuery } from "./golden-set.js";
import { evaluateListDiff, listKey, type RankedList } from "./list-diff.js";
import { hitKey, MODES, TIERS, type Connect, type CorpusBook, type Ranking, type Tier } from "./ranking.js";
import { signalDrops, type BaselineList } from "./signal-diff.js";

// what the Baseline of one tier holds: 113 Golden queries in three modes
const BASELINE_LISTS = 339;
// of those, the lists of Books and Passages; the 36 of Figures join when Figures can be searched (ADR-0057)
const COMPARED_LISTS = 303;
const TOP_K = 10;

/** A Baseline file: its lists and the hash of the golden set they were frozen on. */
export const baselineFile = z.object({
  goldenSetHash: z.string().optional(),
  meta: z.object({ goldenSetHash: z.string().optional() }).optional(),
  perQuery: z.array(
    z.object({
      id: z.string(),
      kind: z.string(),
      mode: z.enum(MODES),
      retrieved: z.array(z.string()),
      maxScore: z.number().optional(),
      reranked: z.boolean().optional(),
      lowConfidence: z.boolean().optional(),
      flagged: z.boolean().optional(),
    }),
  ),
});

/** The golden set and its corpus, as every tier is asked them. */
interface GoldenSet {
  dir: string;
  books: CorpusBook[];
  queries: GoldenQuery[];
  hash: string;
}

/** Whether every tier passed, and the report, one line each. */
export interface GateResult {
  pass: boolean;
  lines: string[];
}

function loadGoldenSet(dir: string): GoldenSet {
  const books = loadCorpus(dir);
  const hash = goldenSetHash(readFileSync(join(dir, "queries.json"), "utf8"));
  return { dir, books, queries: loadQueries(dir, books), hash };
}

/** The lists of one tier's Baseline, or why it cannot be compared. */
function readBaseline(golden: GoldenSet, tier: Tier): BaselineList[] | string {
  const name = `baseline/${tier}.json`;
  if (!existsSync(join(golden.dir, name))) return `the Baseline ${name} is missing`;
  const file = baselineFile.parse(JSON.parse(readFileSync(join(golden.dir, name), "utf8")));
  const lists = file.perQuery;
  if (lists.length !== BASELINE_LISTS) return `the Baseline holds ${lists.length} lists, not ${BASELINE_LISTS}`;
  if ((file.goldenSetHash ?? file.meta?.goldenSetHash) !== golden.hash) {
    return "the Baseline was frozen on another golden set";
  }
  const held = new Set(lists.map((list) => listKey(list.mode, list.id)));
  const lost = golden.queries.flatMap((q) => MODES.map((mode) => listKey(mode, q.id))).find((key) => !held.has(key));
  return lost === undefined ? lists : `the Baseline has no list of ${lost}`;
}

/**
 * Asks the ranking for each list of `baseline`, after it indexed the whole corpus. `moved` are the confidence
 * signals that differ.
 */
async function rank(ranking: Ranking, golden: GoldenSet, baseline: readonly BaselineList[]) {
  for (const book of golden.books) await ranking.indexBook(book);
  const queries = new Map(golden.queries.map((query) => [query.id, query]));
  const current: RankedList[] = [];
  const moved: string[] = [];
  for (const base of baseline) {
    const { id, kind, mode } = base;
    const asked = queries.get(id);
    // a list with no query would be reported as MISSING by the diff
    if (asked === undefined) continue;
    const { query, bookId } = asked;
    const answer = await ranking.ask({ query, mode, figures: false, ...(bookId === undefined ? null : { bookId }) });
    current.push({ id, kind, mode, retrieved: answer.hits.map(hitKey) });
    moved.push(...signalDrops(base, answer));
  }
  return { current, moved };
}

/** One tier's report: its verdict line, and under it the lists and confidence signals that differ. */
async function runTier(connect: Connect, golden: GoldenSet, tier: Tier): Promise<GateResult> {
  const notRun = (why: string) => ({ pass: false, lines: [`${tier}: not run: ${why}`] });
  const baseline = readBaseline(golden, tier);
  if (typeof baseline === "string") return notRun(baseline);
  const figures = new Set(golden.queries.filter((q) => q.target === "figures").map((q) => q.id));
  const compared = baseline.filter((list) => !figures.has(list.id));
  if (compared.length !== COMPARED_LISTS) {
    return notRun(`the Baseline holds ${compared.length} lists of Books and Passages, not ${COMPARED_LISTS}`);
  }
  const connection = await connect(tier);
  if ("missing" in connection) return notRun(connection.missing);
  const { current, moved } = await rank(connection.ranking, golden, compared);
  const { drops } = evaluateListDiff(current, compared, TOP_K);
  const pass = drops.length === 0 && moved.length === 0;
  if (!pass) {
    const signals = moved.length === 1 ? "1 confidence signal differs" : `${moved.length} confidence signals differ`;
    const changed = `${tier}: ${drops.length} of ${compared.length} lists changed`;
    const verdict = moved.length === 0 ? changed : `${changed}; ${signals}`;
    return { pass, lines: [verdict, ...[...drops, ...moved].map((drop) => `  ${drop}`)] };
  }
  const equal = `${tier}: ${compared.length} of ${compared.length} lists equal the Baseline`;
  const waiting = `${baseline.length - compared.length} lists of Figures are not reproduced yet (#1002)`;
  return { pass, lines: [`${equal}; ${waiting}`] };
}

const report = (pass: boolean, lines: string[]): GateResult => ({
  pass,
  lines: [...lines, `eval gate: ${pass ? "PASS" : "FAIL"}`],
});

/** Compares the ranking of every tier with the Baseline of `dir`. */
export async function runGate(connect: Connect, dir: string = import.meta.dirname): Promise<GateResult> {
  let golden: GoldenSet;
  try {
    golden = loadGoldenSet(dir);
  } catch (error) {
    const why = error instanceof Error ? error.message : String(error);
    return report(false, [`the corpus or the golden set cannot be read: ${why}`]);
  }
  const tiers: GateResult[] = [];
  // one tier after another: two model tiers at once would not fit in memory
  for (const tier of TIERS) tiers.push(await runTier(connect, golden, tier));
  return report(
    tiers.every((tier) => tier.pass),
    tiers.flatMap((tier) => tier.lines),
  );
}

/** `pnpm eval --gate`: prints the report and returns the exit code. */
export async function gateMain(argv: readonly string[], connect: Connect): Promise<number> {
  if (argv.length !== 1 || argv[0] !== "--gate") {
    process.stderr.write("usage: pnpm eval --gate\n");
    return 2;
  }
  const { pass, lines } = await runGate(connect);
  process.stdout.write(`${lines.join("\n")}\n`);
  return pass ? 0 : 1;
}

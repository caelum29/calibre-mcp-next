// Where the #587 backtest keeps its data: the extraction and the labels are committed, so the report runs
// again without gh or the model; the classifier inputs carry whole diffs and stay in the gitignored reports/.
import { join } from "node:path";

export const ROOT = join(import.meta.dirname, "..", "..");
export const DATA = join(ROOT, "docs", "deviation-backtest");
export const EXTRACTION = join(DATA, "extraction.json");
export const labelsDir = (model) => join(DATA, "labels", model);
export const INPUTS = join(ROOT, "reports", "deviation-backtest", "inputs");
export const RUBRIC = join(ROOT, ".claude", "agents", "deviation-classifier.md");
// Artem approved the rubric at this commit (2026-12-11); a later edit makes a run tuning, not the scored one
export const RUBRIC_COMMIT = "963034e0";

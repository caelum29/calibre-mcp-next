// Where the #587 backtest keeps its data: the extraction and the labels are committed, so the report runs
// again without gh or the model; the classifier inputs carry whole diffs and stay in the gitignored reports/.
import { join } from "node:path";

/** The repository root. */
export const ROOT = join(import.meta.dirname, "..", "..");
/** The committed evidence: rubric records, extraction and labels. */
export const DATA = join(ROOT, "docs", "deviation-backtest");
/** Each PR's files, triggers, ticket label and items with Artem's decisions. */
export const EXTRACTION = join(DATA, "extraction.json");
/** The label files of one model's run. */
export const labelsDir = (model) => join(DATA, "labels", model);
/** The classifier inputs, which carry whole diffs. */
export const INPUTS = join(ROOT, "reports", "deviation-backtest", "inputs");
/** The approved classifier: its body is the rubric. */
export const RUBRIC = join(ROOT, ".claude", "agents", "deviation-classifier.md");
// Artem approved the rubric at this commit (2026-12-11); a later edit makes a run tuning, not the scored one
export const RUBRIC_COMMIT = "963034e0";

// Where the delegation reviewer's run on past PRs (#1012) keeps its data: the plan and the answers are committed,
// so the report prints again without gh or the model; the inputs hold whole tickets and bodies and stay in the
// gitignored reports/.
import { join } from "node:path";
import { ROOT } from "../deviation-backtest/paths.mjs";

/** The committed evidence: the plan and the answers. */
const DATA = join(ROOT, "docs", "delegation-replay");
/** Both groups of items, the state each PR is replayed on, and what is left out. */
export const PLAN = join(DATA, "plan.json");
/** The answers of the reviewer whose text has the git blob `blob`, one file per PR. */
export const answersDir = (blob) => join(DATA, "answers", blob.slice(0, 8));
/** The reviewer's user message per PR. */
export const INPUTS = join(ROOT, "reports", "delegation-replay", "inputs");
/** The reviewer: its body is the system prompt. */
export const REVIEWER = join(ROOT, ".claude", "agents", "delegation-reviewer.md");
/** The ADR that holds the stop-list and the way out. */
export const RULES = join(ROOT, "docs", "adr", "0069-a-delegated-pr-waits-only-for-what-cannot-be-left-out.md");
/** The ADR that holds the rules on RED lines. */
export const RED_LINE_RULES = join(
  ROOT,
  "docs",
  "adr",
  "0068-a-delegated-ticket-merges-on-a-session-and-a-reviewer.md",
);

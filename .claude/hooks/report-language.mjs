// PreToolUse hook (Remote Control send_message): refuse a report to Artem that is not written in
// Ukrainian (#263). RC sessions reported in English although every brief asked for Ukrainian, and
// Artem had to ask what each term meant. Exit 2 blocks the call and shows the agent the rule.
import { readFileSync } from "node:fs";
import { MIN_UKRAINIAN_SHARE, reportLanguage } from "../../scripts/lib/report-language.mjs";

const SEND_MESSAGE = "mcp__claude-code-remote__send_message";
const RULE =
  "A report to Artem is written in Ukrainian; terms stay in English. Explain each ticket term (budget, Deviation) in one sentence.";

/** The tool input, or undefined when stdin is not JSON: the hook then lets the call through. */
function readInput() {
  try {
    return JSON.parse(readFileSync(0, "utf8"));
  } catch (error) {
    // send_message is the session's only way to report: a broken hook must not silence it
    process.stderr.write(`report-language hook: unreadable tool input, message not checked (${error.message})\n`);
    return undefined;
  }
}

/** Whether the call is a report to Artem: not a live status checklist, not a note to the project's assistant. */
function isReport(input) {
  const toolInput = input?.tool_input;
  return (
    input?.tool_name === SEND_MESSAGE &&
    typeof toolInput?.message === "string" &&
    toolInput.live_status === undefined &&
    toolInput.visibility !== "sent_to_shared_agent"
  );
}

const input = readInput();
if (isReport(input)) {
  const verdict = reportLanguage(input.tool_input.message);
  if (!verdict.ok) {
    const percent = Math.round(verdict.share * 100);
    const needed = MIN_UKRAINIAN_SHARE * 100;
    process.stderr.write(
      `Blocked by .claude/hooks/report-language.mjs (${percent}% of the plain words are Ukrainian, ${needed}% needed): ${RULE}\n`,
    );
    process.exit(2);
  }
}

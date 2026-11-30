// The report-language PreToolUse hook refuses a Remote Control report to Artem that is not in
// Ukrainian (#263). It must never block the session's only way to report on anything else.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const HOOK = join(import.meta.dirname, "../../.claude/hooks/report-language.mjs");
const SEND_MESSAGE = "mcp__claude-code-remote__send_message";
const RULE =
  "A report to Artem is written in Ukrainian; terms stay in English. Explain each ticket term (budget, Deviation) in one sentence.";

const ENGLISH = readFileSync(join(import.meta.dirname, "..", "fixtures", "report-language", "233-english.txt"), "utf8");
const UKRAINIAN = readFileSync(
  join(import.meta.dirname, "..", "fixtures", "report-language", "247-ukrainian.txt"),
  "utf8",
);

function hook(stdin: string) {
  return spawnSync("node", [HOOK], { input: stdin, encoding: "utf8" });
}

// The send_message input Remote Control sessions on the Mac send (keys read from their transcripts).
interface SendMessageInput {
  message?: string | number;
  visibility?: "posted_to_shared_channel" | "sent_to_shared_agent";
  live_status?: "update";
}

function send(toolInput: SendMessageInput, toolName = SEND_MESSAGE) {
  return hook(JSON.stringify({ tool_name: toolName, tool_input: { session_id: "@parent", ...toolInput } }));
}

describe("report-language hook", () => {
  it("refuses an English report to Artem with the rule", () => {
    const result = send({ visibility: "posted_to_shared_channel", message: ENGLISH });
    expect([result.status, result.stderr]).toEqual([2, expect.stringContaining(RULE)]);
  });

  it("passes a Ukrainian report to Artem", () => {
    expect(send({ visibility: "posted_to_shared_channel", message: UKRAINIAN }).status).toBe(0);
  });

  it.each<[string, SendMessageInput]>([
    ["a live status checklist", { live_status: "update", visibility: "posted_to_shared_channel", message: ENGLISH }],
    ["a coordination note to the project's assistant", { visibility: "sent_to_shared_agent", message: ENGLISH }],
    ["a missing message", { visibility: "posted_to_shared_channel" }],
    ["a message that is not text", { visibility: "posted_to_shared_channel", message: 42 }],
  ])("passes %s", (_label, toolInput) => {
    expect(send(toolInput).status).toBe(0);
  });

  it("passes another tool", () => {
    expect(send({ message: ENGLISH }, "mcp__other__send_message").status).toBe(0);
  });

  it("passes malformed input with one line on stderr", () => {
    const result = hook("{not json");
    expect([result.status, result.stderr.trim().split("\n")]).toEqual([
      0,
      [expect.stringContaining("report-language")],
    ]);
  });

  // Artem chose the rule alone over a prefix with the share (PR #268, Deviation 3)
  it("writes the rule alone on stderr", () => {
    const result = send({ message: "Готово, the branch is pushed and the checks are green" });
    expect(result.stderr).toBe(`${RULE}\n`);
  });

  it("passes JSON that is not a tool call", () => {
    expect(hook("null").status).toBe(0);
  });

  it("is registered in .claude/settings.json on send_message", () => {
    const settings = JSON.parse(readFileSync(join(import.meta.dirname, "../../.claude/settings.json"), "utf8"));
    expect(settings.hooks.PreToolUse).toContainEqual({
      matcher: SEND_MESSAGE,
      hooks: [{ type: "command", command: 'node "$CLAUDE_PROJECT_DIR/.claude/hooks/report-language.mjs"' }],
    });
  });
});

// The Deviation classifier's one call, shared by the #587 backtest and the live shadow's CI job (#598): the
// approved rubric as the system prompt of a fresh `claude -p` with no tools, no settings and no CLAUDE.md.
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { answerOf } from "../lib/deviation-backtest/claude-output.mjs";
import { ROOT, RUBRIC } from "./paths.mjs";

const TIMEOUT_MS = 15 * 60 * 1000;
const FRONTMATTER = /^---\n([\s\S]*?)\n---\n/;

/** The rubric file's body without its frontmatter, the model it names and its git blob. */
export function rubricOf() {
  const text = readFileSync(RUBRIC, "utf8");
  const [frontmatter, fields] = FRONTMATTER.exec(text) ?? ["", ""];
  return {
    body: text.slice(frontmatter.length),
    model: /^model:\s*(\S+)$/m.exec(fields)?.[1],
    blob: execFileSync("git", ["hash-object", RUBRIC], { cwd: ROOT, encoding: "utf8" }).trim(),
  };
}

/** One `claude -p` answer: the result text, what the run reports about itself, and its raw output. */
export function ask({ systemPrompt, model, effort, input }) {
  const args = [
    "-p",
    "--model",
    model,
    "--effort",
    effort,
    "--tools",
    "",
    "--setting-sources",
    "",
    "--strict-mcp-config",
    "--no-session-persistence",
    "--system-prompt-file",
    systemPrompt,
    "--output-format",
    "json",
  ];
  // an empty folder: nothing to discover there, no CLAUDE.md, no repository
  const cwd = mkdtempSync(join(tmpdir(), "deviation-classifier-"));
  return new Promise((resolve) => {
    const child = spawn("claude", args, { cwd, stdio: ["pipe", "pipe", "ignore"], timeout: TIMEOUT_MS });
    let stdout = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.on("error", () => resolve({ text: "", error: "claude could not start", stdout }));
    child.on("close", (code) => resolve({ ...answerOf(stdout, code), stdout }));
    child.stdin.end(input);
  });
}

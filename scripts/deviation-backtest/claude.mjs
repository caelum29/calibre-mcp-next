// One call of an agent file, shared by the #587 backtest, the live shadow's CI job (#598) and the replay of the
// delegation reviewer (#1012): the file's body as the system prompt of a fresh `claude -p` with no settings and
// no CLAUDE.md, and with no tools unless the caller names some.
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { answerOf } from "../lib/deviation-backtest/claude-output.mjs";
import { ROOT, RUBRIC } from "./paths.mjs";

const TIMEOUT_MS = 15 * 60 * 1000;
const FRONTMATTER = /^---\n([\s\S]*?)\n---\n/;

/** The agent file's body without its frontmatter, the model it names and its git blob; the rubric by default. */
export function rubricOf(file = RUBRIC) {
  const text = readFileSync(file, "utf8");
  const [frontmatter, fields] = FRONTMATTER.exec(text) ?? ["", ""];
  return {
    body: text.slice(frontmatter.length),
    model: /^model:\s*(\S+)$/m.exec(fields)?.[1],
    blob: execFileSync("git", ["hash-object", file], { cwd: ROOT, encoding: "utf8" }).trim(),
  };
}

// an empty folder: nothing to discover there, no CLAUDE.md, no repository
const emptyFolder = () => mkdtempSync(join(tmpdir(), "deviation-classifier-"));

/**
 * One `claude -p` answer: the result text, what the run reports about itself, and its raw output. `tools` (a
 * comma-separated list) work in `cwd`.
 */
export function ask({ systemPrompt, model, effort, input, tools = "", cwd = emptyFolder(), env = process.env }) {
  const args = [
    "-p",
    "--model",
    model,
    "--effort",
    effort,
    "--tools",
    tools,
    "--setting-sources",
    "",
    "--strict-mcp-config",
    "--no-session-persistence",
    "--system-prompt-file",
    systemPrompt,
    "--output-format",
    "json",
  ];
  return new Promise((resolve) => {
    const child = spawn("claude", args, { cwd, env, stdio: ["pipe", "pipe", "ignore"], timeout: TIMEOUT_MS });
    let stdout = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.on("error", () => resolve({ text: "", error: "claude could not start", stdout }));
    child.on("close", (code) => resolve({ ...answerOf(stdout, code), stdout }));
    child.stdin.end(input);
  });
}

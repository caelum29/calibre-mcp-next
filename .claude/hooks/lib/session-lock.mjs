// Reads and writes the worktree lock for the session-start and Stop hooks (#264). The file lives in
// the worktree's own git dir, so each worktree has one and it is never committed.
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { lockVerdict } from "../../../scripts/lib/worktree-lock.mjs";

const LOCK_FILE = "claude-sessions.json";
// a hook's own process and shell exit at once; the session lives as long as its Claude Code process
const CLAUDE = "claude";

/** Whether a process with `pid` exists; one owned by another user still counts. */
function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
}

/** The parent pid and command name of `pid`, or undefined when ps does not know it. */
function processInfo(pid) {
  const ps = spawnSync("ps", ["-o", "ppid=,comm=", "-p", String(pid)], { encoding: "utf8" });
  const found = /^\s*(\d+)\s+(.+?)\s*$/.exec(ps.stdout ?? "");
  return found === null ? undefined : { ppid: Number(found[1]), command: found[2] };
}

/**
 * The pid of the Claude Code process that ran this hook: its nearest ancestor named `claude`. Run
 * outside Claude Code (a test, a shell), the outermost ancestor below init stands in for the session.
 */
function claudePid() {
  let outermost = process.ppid;
  for (let pid = process.ppid; pid > 1;) {
    const info = processInfo(pid);
    if (info === undefined) break;
    if (basename(info.command) === CLAUDE) return pid;
    outermost = pid;
    pid = info.ppid;
  }
  return outermost;
}

/** Path of the lock file in the git dir of the checkout at `cwd`, or undefined outside git. */
function lockPath(cwd) {
  const gitDir = spawnSync("git", ["rev-parse", "--absolute-git-dir"], { cwd, encoding: "utf8" });
  return gitDir.status === 0 ? join(gitDir.stdout.trim(), LOCK_FILE) : undefined;
}

/** The lock file's text, or undefined when it cannot be read. */
function readText(path) {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
}

/** The lock verdict for session `me` in the worktree at `cwd`, with the lock file's path. */
function verdictFor(cwd, me) {
  const path = lockPath(cwd);
  return path === undefined ? undefined : { path, ...lockVerdict(readText(path), me, isAlive) };
}

/** The other live sessions in the worktree at `cwd`, as session `id` sees them. */
export function otherSessions(cwd, id) {
  // the time is not stored here: only the other entries are read
  return verdictFor(cwd, { id, pid: claudePid(), since: "" })?.others ?? [];
}

/**
 * Stores session `id` in the worktree's lock, with dead and malformed entries dropped, and returns the
 * other live sessions there.
 */
export function holdWorktree(cwd, id) {
  const verdict = verdictFor(cwd, { id, pid: claudePid(), since: new Date().toISOString() });
  if (verdict === undefined) return [];
  try {
    writeFileSync(verdict.path, `${JSON.stringify(verdict.lock, null, 2)}\n`);
  } catch (error) {
    // the lock only warns: a session must still start, and install, without it
    process.stderr.write(`session-start: the worktree lock was not written: ${error.message}\n`);
  }
  return verdict.others;
}

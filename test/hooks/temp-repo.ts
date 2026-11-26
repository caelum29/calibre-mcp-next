// Temp git repos for the git hook tests (#79). Git runs with no GIT_* variables and no user or system
// config, so nothing here can read or write the real repository (every worktree shares its config).
import { execFileSync } from "node:child_process";
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach } from "vitest";

export const ROOT = join(import.meta.dirname, "../..");

const scratch: string[] = [];
afterEach(() => {
  for (const dir of scratch.splice(0)) rmSync(dir, { recursive: true, force: true });
});

export const env: NodeJS.ProcessEnv = {
  ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_"))),
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "t",
  GIT_AUTHOR_EMAIL: "t@example.test",
  GIT_COMMITTER_NAME: "t",
  GIT_COMMITTER_EMAIL: "t@example.test",
};

export function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

export function write(root: string, relative: string, content: string): void {
  mkdirSync(dirname(join(root, relative)), { recursive: true });
  writeFileSync(join(root, relative), content);
}

export function read(root: string, relative: string): string {
  return readFileSync(join(root, relative), "utf8");
}

export function script(root: string, relative: string, content: string): void {
  write(root, relative, content);
  chmodSync(join(root, relative), 0o755);
}

export function tempDir(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "githook-")));
  scratch.push(dir);
  return dir;
}

export function copyFromRepo(root: string, ...paths: string[]): void {
  for (const path of paths) cpSync(join(ROOT, path), join(root, path), { recursive: true });
}

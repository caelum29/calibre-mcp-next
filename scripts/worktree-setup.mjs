// `pnpm worktree:setup`: makes a fresh checkout or git worktree ready to run `pnpm check`.
// Installs the locked dependencies when node_modules is missing or differs from pnpm-lock.yaml, links
// the Test library and .env from the main checkout (gitignored, so a worktree does not get them), and
// prints what is available. Safe to run again. The SessionStart hook runs it under the same condition.
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, symlinkSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { isInstallCurrent } from "./lib/install-current.mjs";

const root = resolve(import.meta.dirname, "..");
const lines = [];

function git(...args) {
  const out = spawnSync("git", args, { cwd: root, encoding: "utf8" });
  return out.status === 0 ? out.stdout.trim() : undefined;
}

function install() {
  if (isInstallCurrent(root)) {
    return "dependencies: up to date";
  }
  const run = spawnSync("pnpm", ["install", "--frozen-lockfile"], {
    cwd: root,
    stdio: ["ignore", "ignore", "inherit"],
  });
  if (run.status === 0) {
    return "dependencies: installed now";
  }
  throw new Error("pnpm install failed. Run `mise install` for the pinned Node and pnpm, then try again.");
}

/** The main checkout is the parent of the shared git dir; a worktree has its own working tree. */
function mainCheckout() {
  const common = git("rev-parse", "--path-format=absolute", "--git-common-dir");
  return common === undefined ? undefined : dirname(common);
}

/**
 * Gitignored files live in the main checkout only: the Test library (docs/test-library.md) and
 * .env. Link them into this worktree. The shared info/exclude hides the link, because a symlink is
 * not matched by the directory pattern `assets/test-library/` in .gitignore.
 */
function linkFromMain(relative, missing) {
  const main = mainCheckout();
  const here = join(root, relative);
  const source = main === undefined ? undefined : join(main, relative);
  if (existsSync(here)) {
    return `${relative}: present`;
  }
  if (source === undefined || main === root || !existsSync(source)) {
    return `${relative}: not found (${missing})`;
  }
  mkdirSync(dirname(here), { recursive: true });
  symlinkSync(source, here);
  const exclude = git("rev-parse", "--path-format=absolute", "--git-path", "info/exclude");
  if (exclude !== undefined && !readFileSync(exclude, "utf8").includes(`/${relative}\n`)) {
    appendFileSync(exclude, `/${relative}\n`);
  }
  return `${relative}: linked to ${source}`;
}

// The tracked pre-commit hook (.githooks/), set relative in the config that all worktrees share.
// Claude Code's worktree creation can override it with the main checkout's absolute .githooks
// (#122, docs/agents/environment.md). The hook checks the worktree the commit runs in either way,
// so print the value in effect and leave an override alone: Claude Code writes it again on the next
// worktree it creates. To see every value: `git config --show-origin --show-scope --get-all core.hooksPath`.
function enableGitHooks() {
  if (git("config", "core.hooksPath", ".githooks") === undefined) {
    return "git hooks: not enabled (could not set core.hooksPath)";
  }
  const effective = git("config", "--show-scope", "--get", "core.hooksPath");
  if (effective === undefined) {
    return "git hooks: core.hooksPath = .githooks set, but git could not tell the value in effect";
  }
  const [scope, value] = effective.split("\t");
  const line = `git hooks: core.hooksPath = ${value} (${scope} config)`;
  // A local value is the one just set: anything else in effect overrides it.
  return scope === "local"
    ? line
    : `${line}, which overrides the shared .githooks set here; the hook still checks this worktree`;
}

// `ebook-convert` is often a shell alias, which a script cannot see: try the Calibre app on macOS.
const CALIBRE_APP = "/Applications/calibre.app/Contents/MacOS/";

function tool(name, versionArgs = ["--version"]) {
  const path = existsSync(join(CALIBRE_APP, name)) ? join(CALIBRE_APP, name) : name;
  const out = spawnSync(path, versionArgs, { encoding: "utf8" });
  return out.error ? `${name}: missing` : `${name}: ${(out.stdout || out.stderr).split("\n")[0].trim()}`;
}

function pinned() {
  const want = /^node = "(\d+)"/m.exec(readFileSync(join(root, "mise.toml"), "utf8"))?.[1];
  const have = process.versions.node.split(".")[0];
  return want === have
    ? `node: ${process.versions.node}`
    : `node: ${process.versions.node} (mise.toml pins ${want}: run \`mise install\`)`;
}

try {
  lines.push(
    install(),
    linkFromMain("assets/test-library", "only needed to re-record fixtures"),
    linkFromMain(".env", "optional: copy .env.example"),
    enableGitHooks(),
    pinned(),
    tool("pnpm"),
    `${tool("pdftotext", ["-v"])} (PDF text tests; CI installs poppler-utils too)`,
    tool("ebook-convert").replace(/missing/, "missing (EPUB text tests skip)"),
  );
  process.stdout.write(`${lines.join("\n")}\n`);
} catch (error) {
  process.stderr.write(`${error.message}\n`);
  process.exit(1);
}

// `pnpm worktree:setup`: makes a fresh checkout or git worktree ready to run `pnpm check`.
// Installs the locked dependencies when node_modules is missing, links the Test library from the
// main checkout (gitignored, so a worktree does not get it), and prints what is available.
// Safe to run again. The SessionStart hook runs it when node_modules is missing.
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, readFileSync, symlinkSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const lines = [];

function git(...args) {
  const out = spawnSync("git", args, { cwd: root, encoding: "utf8" });
  return out.status === 0 ? out.stdout.trim() : undefined;
}

function install() {
  if (existsSync(join(root, "node_modules"))) {
    return "dependencies: installed";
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

/** The Test library is gitignored and lives in the main checkout only (docs/test-library.md). */
function linkTestLibrary() {
  const main = mainCheckout();
  const here = join(root, "assets", "test-library");
  const source = main === undefined ? undefined : join(main, "assets", "test-library");
  if (existsSync(here)) {
    return "test library: present";
  }
  if (source === undefined || main === root || !existsSync(source)) {
    return "test library: not found (only needed to re-record)";
  }
  spawnSync("mkdir", ["-p", join(root, "assets")]);
  symlinkSync(source, here);
  // A symlink is not matched by the directory pattern `assets/test-library/` in .gitignore.
  const exclude = git("rev-parse", "--path-format=absolute", "--git-path", "info/exclude");
  if (exclude !== undefined && !readFileSync(exclude, "utf8").includes("/assets/test-library\n")) {
    appendFileSync(exclude, "/assets/test-library\n");
  }
  return `test library: linked to ${source}`;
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
    linkTestLibrary(),
    pinned(),
    tool("pnpm"),
    `${tool("pdftotext", ["-v"])} (PDF text tests; CI gets it with the extraction ticket)`,
    tool("ebook-convert").replace(/missing/, "missing (EPUB text tests skip)"),
  );
  process.stdout.write(`${lines.join("\n")}\n`);
} catch (error) {
  process.stderr.write(`${error.message}\n`);
  process.exit(1);
}

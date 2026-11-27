// `pnpm port:check`: proves a port kept every assertion of the Old server's tests (ADR-0017). Reads the
// old tests at a commit of the old repository (local checkout or git URL) and the ported tests here,
// prints each old assertion the port changed or dropped, and exits 1 if there is any (#101).
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { countAssertions, missingAssertions } from "./lib/port-check.mjs";

const USAGE = "usage: pnpm port:check --old <path-or-git-url>@<sha> [--new <rev>] <old-path>[=<new-path>] …";
const HELP = `${USAGE}
  --old   the old repository and commit: a local checkout or a git URL, then @ and the sha
  --new   read the ported tests at this revision of this repository (default: the working tree)
  <old-path>[=<new-path>]   a test file or directory in the old repository, and where its port
                            lives here (default: the same path); directories map all *.test.* files`;
const TEST_FILE = /\.test\.[cm]?[jt]sx?$/;
const temporary = [];

/** A mistake in the command line or its inputs: printed without a stack, exit code 2. */
class UsageError extends Error {}

function git(cwd, args) {
  const run = spawnSync("git", args, { cwd, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  if (run.status !== 0) throw new UsageError(`port:check: git ${args.join(" ")} failed: ${run.stderr.trim()}`);
  return run.stdout;
}

// `git@host:repo.git@sha` holds two @, so the commit is what follows the last one.
function parseOld(spec) {
  const at = spec.lastIndexOf("@");
  if (at <= 0 || at === spec.length - 1) throw new UsageError(HELP);
  return { source: spec.slice(0, at), sha: spec.slice(at + 1) };
}

// A git URL is cloned without blobs or checkout: only the mapped files are fetched, by `git show`.
function openOld(source, sha) {
  const name = `the old repository at ${sha.slice(0, 7)}`;
  if (existsSync(source)) return gitTree(source, sha, name);
  const dir = mkdtempSync(join(tmpdir(), "port-check-"));
  temporary.push(dir);
  git(tmpdir(), ["clone", "--quiet", "--filter=blob:none", "--no-checkout", source, dir]);
  return gitTree(dir, sha, name);
}

function gitTree(dir, rev, name) {
  return {
    name,
    list: (path) => git(dir, ["ls-tree", "-r", "--name-only", rev, "--", path]).split("\n").filter(Boolean),
    read: (path) => git(dir, ["show", `${rev}:${path}`]),
  };
}

function workTree(root) {
  const list = (path) => {
    const full = join(root, path);
    if (!existsSync(full)) return [];
    if (statSync(full).isFile()) return [path];
    return readdirSync(full, { recursive: true }).map((file) => join(path, String(file)).replaceAll("\\", "/"));
  };
  return { name: "the ported tests", list, read: (path) => readFileSync(join(root, path), "utf8") };
}

// A path named on its own is taken as given; a directory contributes its test files.
function filesOf(tree, path) {
  const listed = tree.list(path);
  const files = listed.length === 1 && listed[0] === path ? listed : listed.filter((file) => TEST_FILE.test(file));
  if (files.length === 0) throw new UsageError(`port:check: no test files at ${path} in ${tree.name}`);
  return files.map((file) => ({ path: file, text: tree.read(file) }));
}

function report(oldFiles, newFiles, sha) {
  const missing = missingAssertions(oldFiles, newFiles);
  const total = countAssertions(oldFiles);
  const lines = missing.map(({ path, line, text }) => `${path}:${line}  ${text}`);
  lines.push(
    missing.length === 0
      ? `port:check: all ${total} old assertions are in the ported tests (old ${sha})`
      : `port:check: ${missing.length} of ${total} old assertions are missing from the ported tests (old ${sha})`,
  );
  process.stdout.write(`${lines.join("\n")}\n`);
  return missing.length === 0 ? 0 : 1;
}

function main(argv) {
  const { values, positionals } = parseArgs({
    args: argv,
    options: { old: { type: "string" }, new: { type: "string" } },
    allowPositionals: true,
  });
  if (values.old === undefined || positionals.length === 0) throw new UsageError(HELP);
  const { source, sha } = parseOld(values.old);
  const oldTree = openOld(source, sha);
  const newTree = values.new === undefined ? workTree(process.cwd()) : gitTree(process.cwd(), values.new, values.new);
  const pairs = positionals.map((mapping) => {
    const [oldPath, newPath = oldPath] = mapping.split("=");
    return [filesOf(oldTree, oldPath), filesOf(newTree, newPath)];
  });
  return report(
    pairs.flatMap(([old]) => old),
    pairs.flatMap(([, ported]) => ported),
    sha.slice(0, 7),
  );
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  if (!(error instanceof UsageError)) throw error;
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 2;
} finally {
  for (const dir of temporary) rmSync(dir, { recursive: true, force: true });
}

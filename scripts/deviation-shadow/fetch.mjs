// `pnpm deviation-shadow fetch` (#599): downloads the CI job's encrypted labels and decrypts them into the
// named folder. It prints which files it wrote, never a label.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { labelFile } from "./labels.mjs";

const MODELS = ["opus", "sonnet"];
// a `parity-` artifact relabels a decided PR, so the name must start with the shadow's own
const ARTIFACT = /^deviation-shadow-(\d+)-\w+$/;
const LIST = [
  "api",
  "--paginate",
  "repos/{owner}/{repo}/actions/artifacts?per_page=100",
  "--jq",
  ".artifacts[] | {name, created_at, expired, run: .workflow_run.id}",
];

const run = (command, args) => execFileSync(command, args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });

/** Each PR's newest artifact: the job stops at the first decision, so that is the last head before it. */
function newestArtifacts() {
  const found = new Map();
  for (const line of run("gh", LIST).split("\n").filter(Boolean)) {
    const artifact = JSON.parse(line);
    const pr = Number(ARTIFACT.exec(artifact.name)?.[1]);
    if (!pr || artifact.expired) continue;
    const other = found.get(pr);
    if (other === undefined || artifact.created_at > other.created_at) found.set(pr, artifact);
  }
  return [...found].toSorted(([a], [b]) => a - b);
}

/** The artifact's decrypted records, by model; the ciphertext is removed again. */
function recordsOf({ name, run: id }, identity) {
  const dir = mkdtempSync(join(tmpdir(), "deviation-fetch-"));
  try {
    run("gh", ["run", "download", String(id), "-n", name, "-D", dir]);
    return MODELS.flatMap((model) => {
      const file = join(dir, `${model}.json.age`);
      if (!existsSync(file)) return [];
      return [{ model, record: JSON.parse(run("age", ["--decrypt", "-i", identity, file])) }];
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Whether `old` is worth more than `record`: it holds verdicts the new one lacks, or was labelled later. */
function outranks(old, record) {
  if (Boolean(old.verdicts) !== Boolean(record.verdicts)) return Boolean(old.verdicts);
  return Date.parse(old.labelledAt) >= Date.parse(record.labelledAt);
}

/** Writes `record` unless the file there outranks it, as a manual run may. */
function keepNewest(file, record) {
  const old = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : undefined;
  if (old !== undefined && outranks(old, record)) return false;
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(record, undefined, 2)}\n`);
  return true;
}

/** The git directory that `dir`, or its nearest existing parent, belongs to; worktrees share one. */
function repositoryOf(dir) {
  let at = resolve(dir);
  while (!existsSync(at)) at = dirname(at);
  const args = ["-C", at, "rev-parse", "--path-format=absolute", "--git-common-dir"];
  const found = spawnSync("git", args, { encoding: "utf8" });
  return found.status === 0 ? realpathSync(found.stdout.trim()) : undefined;
}

/** Whether `dir` lies in any checkout of this repository, where no label may be written. */
export const inRepository = (dir) => repositoryOf(dir) === repositoryOf(import.meta.dirname);

/** Downloads and decrypts every PR's newest labels into `dir`. */
export function fetchLabels(dir, identity) {
  for (const [pr, artifact] of newestArtifacts()) {
    const written = recordsOf(artifact, identity)
      .filter(({ model, record }) => keepNewest(labelFile(dir, model, pr), record))
      .map(({ model }) => model);
    process.stdout.write(`#${pr}: ${written.length === 0 ? "already there" : `wrote ${written.join(", ")}`}\n`);
  }
}

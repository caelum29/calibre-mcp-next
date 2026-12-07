// Refuses turning auto-merge on (#409): GitHub would merge the PR later, once the required checks pass,
// with no hook looking at it then. It calls no `gh`, so guard-git asks it before the rules that do.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { commandReader, GH_API, GH_PR_MERGE, notFlagValues } from "./merge-target.mjs";
import { directoryAfter } from "./pr-merge.mjs";
import { blankQuoted } from "./shell-words.mjs";

const REFUSAL =
  "auto-merge hands the merge to GitHub, which merges once the required checks pass, with no look at the PR by this hook then. Instead wait for CI in the background (`gh pr checks <N> --watch` with run_in_background), then run `gh pr merge <N>` without --auto.";
const MUTATION = "enablePullRequestAutoMerge";
// `gh pr merge --auto=false` merges now: gh reads the value with Go's strconv.ParseBool
const NOT_TRUE = new Set(["0", "f", "F", "false", "FALSE", "False"]);
const FIELD_FLAGS = new Set(["-f", "-F", "--raw-field", "--field", "--input"]);
// only `-F name=@path` reads its value from a file, `@-` from stdin; `-f` sends it as it is
const READS_FILES = /^(?:-F|--field)$/;
// `< path` on the command's own line; `<<` and `<<<` bring text, which the whole command holds
const STDIN_FILE = /(?<![<\d&])<(?![<&(])[^\S\n]*([^\s;&|()<>]+)/;
const COMMAND_END = /[\n;&|]/;

/** The words of a found command, each expanded where the hook can, else as written. */
function valuesOf({ words, expand }) {
  return words.map((word) => expand(word).value ?? word);
}

/** A `gh pr merge` with `--auto`, or `--auto=<v>` with a true `v`, outside a flag's value. */
function autoFlag(found) {
  const auto = notFlagValues(valuesOf(found)).some(
    (value) => value === "--auto" || (value.startsWith("--auto=") && !NOT_TRUE.has(value.slice("--auto=".length))),
  );
  return auto ? [{ flag: "--auto" }] : [];
}

/** The `[flag, value]` of each field and `--input` of a `gh api` call: `-f v`, `-fv`, `--field v`, `--field=v`. */
function fieldsOf(values) {
  return values.flatMap((value, index) => {
    if (FIELD_FLAGS.has(value)) return index + 1 < values.length ? [[value, values[index + 1]]] : [];
    const long = /^(--raw-field|--field|--input)=([\s\S]*)$/.exec(value);
    if (long !== null) return [[long[1], long[2]]];
    return /^-[fF]./.test(value) ? [[value.slice(0, 2), value.slice(2)]] : [];
  });
}

/** Where a field or `--input` gives the GraphQL query: `{ query }` text, a `{ file }` (`-` is stdin), or `{}`. */
function querySource([flag, value]) {
  if (flag === "--input") return { file: value };
  const [, name, given] = /^([^=]*)=([\s\S]*)$/.exec(value) ?? [];
  if (name !== "query") return {};
  return READS_FILES.test(flag) && given.startsWith("@") ? { file: given.slice(1) } : { query: given };
}

/** What a `gh` call at `index` reads on stdin: the whole command (a heredoc, a pipe), and a `< path` file. */
function stdinOf(command, index) {
  const own = blankQuoted(command).slice(index).split(COMMAND_END)[0];
  const file = STDIN_FILE.exec(own)?.[1];
  return [{ query: command }, ...(file === undefined ? [] : [{ file }])];
}

/** The queries a `gh api graphql` call sends, as `{ query }` or the `{ file }` it reads one from. */
function graphqlQueries(found, command) {
  if (!valuesOf(found).includes("graphql")) return [];
  return fieldsOf(valuesOf(found)).flatMap((field) => {
    const source = querySource(field);
    if (source.file === "-") return stdinOf(command, found.index);
    return source.query === undefined && source.file === undefined ? [] : [source];
  });
}

/** Whether one call turns auto-merge on; a query file the hook cannot read does not. */
function turnsOn({ flag, query, file, dirs }, cwd) {
  if (flag !== undefined) return true;
  if (query !== undefined) return query.includes(MUTATION);
  try {
    return readFileSync(resolve(directoryAfter(cwd, dirs), file), "utf8").includes(MUTATION);
  } catch {
    return false;
  }
}

/** The refusal guard-git gives a `command` that turns auto-merge on, else undefined. */
export function autoMergeRefusal(command, { cwd, env }) {
  const read = commandReader(command, env);
  const calls = [...read(GH_PR_MERGE, autoFlag), ...read(GH_API, graphqlQueries)];
  return calls.some((call) => turnsOn(call, cwd)) ? REFUSAL : undefined;
}

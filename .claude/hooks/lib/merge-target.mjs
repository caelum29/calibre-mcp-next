// Reads which PRs a command merges, through `gh pr merge` or a `gh api` PUT to `…/pulls/<N>/merge`, so
// guard-git can check them first (#280). A PR named in a way the hook cannot expand is `unknown`. It also
// reads which calls turn auto-merge on, which guard-git refuses outright (#409).
import { blankHeredocs, blankQuoted, expandWord, variablesAfter, wordsAt } from "./shell-words.mjs";

const GH_PR_MERGE = /\bgh\s+pr\s+merge(?=$|[\s;&|)])/g;
const GH_API = /\bgh\s+api(?=\s)/g;
// a redirection with its target: `2>&1` must not read as a PR number
const REDIRECT = /(?:(?<=\s)\d+|&)?[<>]+\|?&?[^\S\n]*[^\s;&|()<>]*/g;
// quoted text is matched too, so a # inside quotes starts no comment and a comment's ' opens no quote
const QUOTED_OR_COMMENT = /'[^']*'|"(?:[^"\\]|\\[\s\S])*"|(?<=^|\s)#[^\n]*/g;
const CHANGES_DIRECTORY = /(?<=^|[;&|({\n]|\b(?:then|do|else)\s)\s*cd(?=$|[\s;&|)])/g;
// a closed subshell's `cd` ends with it
const CLOSED_SUBSHELL = /\([^()]*\)/g;
// every other `gh pr merge` flag is a switch
const VALUE_FLAGS = new Set(
  "-A --author-email -b --body -F --body-file --match-head-commit -R --repo -t --subject".split(" "),
);
// these merge nothing
const NOT_A_MERGE = new Set(["--disable-auto", "--help", "-h"]);
// `gh pr merge --auto=false` merges now, as Go's strconv.ParseBool reads it
const NOT_TRUE = new Set(["0", "f", "F", "false", "FALSE", "False"]);
export const AUTO_MERGE_MUTATION = "enablePullRequestAutoMerge";
const FIELD_FLAGS = new Set(["-f", "-F", "--raw-field", "--field", "--input"]);
// a field `-F name=@path` reads its value from the file, `@-` from stdin
const FROM_FILE = /^(?:-F|--field)$/;
const MERGE_PATH = /(?:^|\/)repos\/(.+)\/pulls\/([^/]+)\/merge$/;
// `gh api` fills `{owner}/{repo}` and `:owner/:repo` with the current repo
const CURRENT_REPO = /[{:]/;

const blank = (text) => " ".repeat(text.length);

/** The command with line continuations, heredoc bodies, redirections and comments turned into spaces, positions kept. */
function readable(command) {
  const text = blankHeredocs(command.replaceAll("\\\n", "  ")).replaceAll(QUOTED_OR_COMMENT, (found) =>
    found.startsWith("#") ? blank(found) : found,
  );
  let result = text;
  for (const { 0: redirect, index } of blankQuoted(text).matchAll(REDIRECT)) {
    result = result.slice(0, index) + blank(redirect) + result.slice(index + redirect.length);
  }
  return result;
}

/** Each command `pattern` starts in `text`: its index, its words, and how to expand one of them. */
function commandsOf(text, pattern, env) {
  return [...blankQuoted(text).matchAll(pattern)].map((match) => {
    const lookup = variablesAfter(text.slice(0, match.index), env);
    return {
      index: match.index,
      words: wordsAt(text, match.index + match[0].length),
      expand: (word) => expandWord(word, lookup),
    };
  });
}

/** The value `words` give the option spelled `short` or `long`: `-X v`, `-Xv`, `--long v`, `--long=v`. */
function optionValue(words, short, long) {
  for (const [index, word] of words.entries()) {
    if (word === short || word === long) return words[index + 1];
    if (word.startsWith(`${long}=`)) return word.slice(long.length + 1);
    if (word.startsWith(short)) return word.slice(short.length);
  }
  return undefined;
}

/** The first argument of `gh pr merge` that is no flag or flag value: a number, URL or branch. */
function selectorOf(words) {
  return words.find((word, index) => !word.startsWith("-") && !VALUE_FLAGS.has(words[index - 1]));
}

/** The PR a `gh pr merge` merges; no selector is the current branch's PR. */
function mergeCommandTarget({ words, expand }) {
  if (words.some((word) => NOT_A_MERGE.has(word))) return [];
  const [selector, repo] = [selectorOf(words), optionValue(words, "-R", "--repo")].map((word) =>
    word === undefined ? {} : expand(word),
  );
  const unknown = selector.unknown ?? repo.unknown;
  return [unknown === undefined ? { selector: selector.value, repo: repo.value } : { unknown }];
}

/** The PR a `gh api` call merges: only a PUT to `repos/<owner>/<repo>/pulls/<N>/merge` does. */
function apiCallTarget({ words, expand }) {
  const method = expand(optionValue(words, "-X", "--method") ?? "").value;
  if (method?.toUpperCase() !== "PUT") return [];
  return words.flatMap((word) => {
    const { value, unknown } = expand(word);
    const path = MERGE_PATH.exec(value ?? word.replaceAll(/["']/g, ""));
    if (path === null) return [];
    if (unknown !== undefined) return [{ unknown }];
    const [, repo, selector] = path;
    return [{ selector, repo: CURRENT_REPO.test(repo) ? undefined : repo }];
  });
}

/** The directories `cd` enters before `index`, in order; one the hook cannot expand is left out. */
function directoriesBefore(text, index, env) {
  return commandsOf(text.slice(0, index).replaceAll(CLOSED_SUBSHELL, blank), CHANGES_DIRECTORY, env)
    .map(({ words, expand }) => {
      // `cd` alone goes home; `cd -` goes where the hook cannot know
      const operand = words.length === 0 ? "~" : words.find((word) => !word.startsWith("-"));
      return operand === undefined ? undefined : expand(operand).value;
    })
    .filter((dir) => dir !== undefined);
}

/** Reads each command a `pattern` starts in `command` with `read`, adding the `cd` directories before it. */
function commandReader(command, env) {
  const text = readable(command);
  return (pattern, read) =>
    commandsOf(text, pattern, env).flatMap((found) =>
      read(found, command).map((target) => ({ ...target, dirs: directoriesBefore(text, found.index, env) })),
    );
}

/**
 * The PRs `command` merges: `{ selector, repo, dirs }` as `gh pr view` takes them (an undefined selector is
 * the current branch's PR, an undefined repo the current one) after a `cd` through `dirs`, or `{ unknown }`
 * naming what the hook cannot expand.
 */
export function mergedPrs(command, env) {
  const read = commandReader(command, env);
  return [...read(GH_PR_MERGE, mergeCommandTarget), ...read(GH_API, apiCallTarget)];
}

/** Whether a `gh pr merge` turns auto-merge on: `--auto`, or `--auto=<v>` with a true `v`. */
function autoMergeCommand({ words, expand }) {
  const values = words.map((word) => expand(word).value ?? word);
  const auto = values.some(
    (value) => value === "--auto" || (value.startsWith("--auto=") && !NOT_TRUE.has(value.slice("--auto=".length))),
  );
  return auto ? [{}] : [];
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

/** Where a field or `--input` reads the GraphQL query from: its own text, a file, or stdin (`-`). */
function querySource([flag, value]) {
  if (flag === "--input") return { file: value };
  const file = FROM_FILE.test(flag) ? /^[^=]*=@([\s\S]+)$/.exec(value)?.[1] : undefined;
  return file === undefined ? { text: value } : { file };
}

/**
 * Whether a `gh api graphql` call may run `enablePullRequestAutoMerge`: `[{}]` when its query holds it,
 * `[{ file }]` for each file it reads the query from; a query on stdin is looked for in the whole command.
 */
function autoMergeApiCall({ words, expand }, command) {
  const values = words.map((word) => expand(word).value ?? word);
  if (!values.includes("graphql")) return [];
  return fieldsOf(values).flatMap((field) => {
    const { text, file } = querySource(field);
    const read = file === "-" ? command : text;
    if (read !== undefined) return read.includes(AUTO_MERGE_MUTATION) ? [{}] : [];
    return [{ file }];
  });
}

/**
 * The calls in `command` that turn auto-merge on: `{ dirs }` for one that does, `{ file, dirs }` for a
 * GraphQL call that does if the file it reads after a `cd` through `dirs` holds the mutation.
 */
export function autoMerges(command, env) {
  const read = commandReader(command, env);
  return [...read(GH_PR_MERGE, autoMergeCommand), ...read(GH_API, autoMergeApiCall)];
}

// Reads which PRs a command merges, through `gh pr merge` or a `gh api` PUT to `…/pulls/<N>/merge`, so
// guard-git can check them first (#280). A PR named in a way the hook cannot expand is `unknown`. Its
// command reader also serves the auto-merge refusal (#409).
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { blankHeredocs, blankQuoted, expandWord, variablesAfter, wordsAt } from "./shell-words.mjs";

export const GH_PR_MERGE = /\bgh\s+pr\s+merge(?=$|[\s;&|)])/g;
export const GH_API = /\bgh\s+api(?=\s)/g;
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

/** The words of `gh pr merge` that are no flag value: `--auto` after `--body` is the body's text. */
export function notFlagValues(words) {
  return words.filter((_word, index) => !VALUE_FLAGS.has(words[index - 1]));
}

/** The first argument of `gh pr merge` that is no flag or flag value: a number, URL or branch. */
function selectorOf(words) {
  return notFlagValues(words).find((word) => !word.startsWith("-"));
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

/** Where the shell is after `cd` through `dirs`: one that does not exist leaves it where it was. */
export function directoryAfter(cwd, dirs) {
  let at = cwd;
  for (const dir of dirs) if (existsSync(resolve(at, dir))) at = resolve(at, dir);
  return at;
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

/**
 * Reads each command a `pattern` starts in `command` with `read(found, command)`, which gives a list of
 * targets; each gets the `cd` directories before its command.
 */
export function commandReader(command, env) {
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

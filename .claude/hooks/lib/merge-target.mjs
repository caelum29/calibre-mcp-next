// Reads which PRs a command merges, through `gh pr merge` or a `gh api` PUT to `…/pulls/<N>/merge`, so
// guard-git can check them first (#280). A PR named in a way the hook cannot expand is `unknown`.
import { blankHeredocs, blankQuoted, expandWord, variablesAfter, wordsAt } from "./shell-words.mjs";

const GH_PR_MERGE = /\bgh\s+pr\s+merge(?=$|[\s;&|)])/g;
const GH_API = /\bgh\s+api(?=\s)/g;
// > < >> &> n> and >& with their target: `2>&1` must not read as a PR number
const REDIRECT = /(?:(?<=\s)\d+|&)?[<>]+\|?&?[^\S\n]*[^\s;&|()<>]*/g;
// every other `gh pr merge` flag is a switch
const VALUE_FLAGS = new Set(
  "-A --author-email -b --body -F --body-file --match-head-commit -R --repo -t --subject".split(" "),
);
// these merge nothing
const NOT_A_MERGE = new Set(["--disable-auto", "--help", "-h"]);
const MERGE_PATH = /(?:^|\/)repos\/(.+)\/pulls\/([^/]+)\/merge$/;
// `gh api` fills `{owner}/{repo}` and `:owner/:repo` with the current repo
const CURRENT_REPO = /[{:]/;

/** The command with line continuations, heredoc bodies and redirections turned into spaces, positions kept. */
function readable(command) {
  const text = blankHeredocs(command.replaceAll("\\\n", "  "));
  let result = text;
  for (const { 0: redirect, index } of blankQuoted(text).matchAll(REDIRECT)) {
    result = result.slice(0, index) + " ".repeat(redirect.length) + result.slice(index + redirect.length);
  }
  return result;
}

/** Each command `pattern` starts in `text`: its words up to a comment, and how to expand one of them. */
function commandsOf(text, pattern, env) {
  return [...blankQuoted(text).matchAll(pattern)].map((match) => {
    const words = wordsAt(text, match.index + match[0].length);
    const comment = words.findIndex((word) => word.startsWith("#"));
    const lookup = variablesAfter(text.slice(0, match.index), env);
    return {
      words: words.slice(0, comment === -1 ? undefined : comment),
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

/**
 * The PRs `command` merges: `{ selector, repo }` as `gh pr view` takes them (an undefined selector is the
 * current branch's PR, an undefined repo the current one), or `{ unknown }` naming what the hook cannot
 * expand.
 */
export function mergedPrs(command, env) {
  const text = readable(command);
  return [
    ...commandsOf(text, GH_PR_MERGE, env).flatMap(mergeCommandTarget),
    ...commandsOf(text, GH_API, env).flatMap(apiCallTarget),
  ];
}

// Reads which branches a `git push` sends and which PR a `gh pr edit` changes, so guard-git can
// refuse both when that PR is already merged or closed (#264). It reads the command with quoted text
// emptied, so a commit message that names a push is not one.

/** Stands for the current branch of the command's directory. */
export const CURRENT_BRANCH = "HEAD";

// a command ends at the next separator; a heredoc body is already gone from the code
const COMMAND_END = /[;&|\n]/;
// git options before `push`: -C names the directory it runs in, -c sets a config value
const GIT_PUSH = /\bgit((?:\s+-[Cc]\s+\S+)*)\s+push\b/g;
const GH_PR_EDIT = /\bgh\s+pr\s+edit\b/g;
// these pushes send no branch a PR could be open for
const SENDS_NO_BRANCH = new Set(["--delete", "-d", "--tags", "--all", "--mirror"]);
const PUSH_VALUE_OPTIONS = new Set(["-o", "--push-option", "--repo", "--receive-pack", "--exec"]);
// every other `gh pr edit` option takes a value
const EDIT_SWITCHES = new Set(["--remove-milestone", "-h", "--help"]);

/** The words of `text`, up to a shell comment, without redirections. */
function wordsOf(text) {
  const words = text.split(/\s+/).filter((word) => word !== "");
  const comment = words.findIndex((word) => word.startsWith("#"));
  return words.slice(0, comment === -1 ? undefined : comment).filter((word) => !/[<>]/.test(word));
}

/** Each command `pattern` starts in `code`: its match and its words up to that command's end. */
function commandsOf(code, pattern) {
  return [...code.matchAll(pattern)].map((match) => {
    const rest = code.slice(match.index + match[0].length);
    const end = rest.search(COMMAND_END);
    return { match, words: wordsOf(end === -1 ? rest : rest.slice(0, end)) };
  });
}

/** The value `words` give the first of `options`, or undefined. */
function optionValue(words, options) {
  const index = words.findIndex((word) => options.includes(word));
  return index === -1 ? undefined : words[index + 1];
}

/** The arguments of `words` that are not options or option values. */
function positionals(words, takesValue) {
  const found = [];
  for (let index = 0; index < words.length; index += 1) {
    const word = words[index];
    if (!word.startsWith("-")) found.push(word);
    else if (takesValue(word)) index += 1;
  }
  return found;
}

/** The branch a refspec pushes to, CURRENT_BRANCH for HEAD, or undefined for a deletion or a tag. */
function destination(refspec) {
  const spec = refspec.replace(/^\+/, "");
  const colon = spec.indexOf(":");
  if (colon === 0) return undefined;
  const ref = colon === -1 ? spec : spec.slice(colon + 1);
  if (ref === "HEAD" || ref === "@") return CURRENT_BRANCH;
  if (ref.startsWith("refs/") && !ref.startsWith("refs/heads/")) return undefined;
  return ref.replace(/^refs\/heads\//, "");
}

/** The branches a `git push` with `words` sends; CURRENT_BRANCH for the current one. */
function branchesOf(words) {
  if (words.some((word) => SENDS_NO_BRANCH.has(word))) return [];
  const [, ...refspecs] = positionals(words, (option) => PUSH_VALUE_OPTIONS.has(option));
  if (refspecs.length === 0) return [CURRENT_BRANCH];
  return refspecs.map((refspec) => destination(refspec)).filter((branch) => branch !== undefined);
}

/**
 * The branches the `git push` commands in `code` send, each with the directory `git -C` runs it in
 * (undefined for the command's own); CURRENT_BRANCH for the current branch.
 */
export function pushedBranches(code) {
  return commandsOf(code, GIT_PUSH).flatMap(({ match, words }) => {
    const dir = optionValue(wordsOf(match[1]), ["-C"]);
    return branchesOf(words).map((branch) => ({ branch, dir }));
  });
}

/**
 * The PRs the `gh pr edit` commands in `code` change: `{ number }`, or `{ branch }` for a branch's PR,
 * each with the repo `-R` names (undefined for the command directory's own).
 */
export function editedPrs(code) {
  return commandsOf(code, GH_PR_EDIT).map(({ words }) => {
    const repo = optionValue(words, ["-R", "--repo"]);
    const [selector] = positionals(words, (option) => !EDIT_SWITCHES.has(option) && !option.includes("="));
    const number = /^(\d+)$/.exec(selector ?? "") ?? /\/pull\/(\d+)/.exec(selector ?? "");
    if (number !== null) return { number: Number(number[1]), repo };
    return { branch: selector ?? CURRENT_BRANCH, repo };
  });
}

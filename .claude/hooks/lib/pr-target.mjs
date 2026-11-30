// Reads which branches a `git push` sends and which PR a `gh pr edit` changes, so guard-git can
// refuse both when that PR is already merged or closed (#264). It reads the command with quoted text
// emptied, so a commit message that names a push is not one.

/** Stands for the current branch of the command's directory. */
export const CURRENT_BRANCH = "HEAD";

// a command ends at the next separator; a heredoc body is already gone from the code
const COMMAND_END = /[;&|\n]/;
const GIT_PUSH = /\bgit\s+push\b/g;
const GH_PR_EDIT = /\bgh\s+pr\s+edit\b/g;
// these pushes send no branch a PR could be open for
const SENDS_NO_BRANCH = new Set(["--delete", "-d", "--tags", "--all", "--mirror"]);
const PUSH_VALUE_OPTIONS = new Set(["-o", "--push-option", "--repo", "--receive-pack", "--exec"]);
// every other `gh pr edit` option takes a value
const EDIT_SWITCHES = new Set(["--remove-milestone", "-h", "--help"]);

/** The words of each command `pattern` starts in `code`, up to that command's end, without redirections. */
function commandsOf(code, pattern) {
  return [...code.matchAll(pattern)].map((match) => {
    const rest = code.slice(match.index + match[0].length);
    const end = rest.search(COMMAND_END);
    const words = (end === -1 ? rest : rest.slice(0, end)).split(/\s+/);
    return words.filter((word) => word !== "" && !/[<>]/.test(word));
  });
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

/** The branches the `git push` commands in `code` send; CURRENT_BRANCH for the current one. */
export function pushedBranches(code) {
  return commandsOf(code, GIT_PUSH).flatMap((words) => {
    if (words.some((word) => SENDS_NO_BRANCH.has(word))) return [];
    const [, ...refspecs] = positionals(words, (option) => PUSH_VALUE_OPTIONS.has(option));
    if (refspecs.length === 0) return [CURRENT_BRANCH];
    return refspecs.map((refspec) => destination(refspec)).filter((branch) => branch !== undefined);
  });
}

/** The PRs the `gh pr edit` commands in `code` change: `{ number }`, or `{ branch }` for a branch's PR. */
export function editedPrs(code) {
  return commandsOf(code, GH_PR_EDIT).map((words) => {
    const [selector] = positionals(words, (option) => !EDIT_SWITCHES.has(option) && !option.includes("="));
    const number = /^#?(\d+)$/.exec(selector ?? "") ?? /\/pull\/(\d+)/.exec(selector ?? "");
    if (number !== null) return { number: Number(number[1]) };
    return { branch: selector ?? CURRENT_BRANCH };
  });
}

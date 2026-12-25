// Refuses a recursive `cp` of the Test library that copies its symlink: in a worktree
// `assets/test-library` links to the main checkout's library, so a write to such a "copy" changes
// the real one (#834, seen on #499). A source in a variable or a glob, or `cd assets` first, passes.
import { ASSIGNMENT, nameOf, RESERVED, RUNNERS, shellCommands } from "./shell-commands.mjs";

// the entry itself: with a trailing `/` or `/.` `cp` copies the folder the link points to
const LIBRARY = /(?:^|\/)assets\/test-library$/;

/** The arguments of the `cp` call `words` run, past assignments, reserved words and runners. */
function cpArgs(words) {
  let at = words.findIndex((word) => !ASSIGNMENT.test(word) && !RESERVED.has(word));
  if (RUNNERS.has(nameOf(words[at]))) at = words.findIndex((word, index) => index > at && nameOf(word) === "cp");
  return at !== -1 && nameOf(words[at]) === "cp" ? words.slice(at + 1) : undefined;
}

/** Whether `args` copy a folder recursively and keep the links in it. */
function keepsLinks(args) {
  const end = args.indexOf("--");
  const options = end === -1 ? args : args.slice(0, end);
  const clusters = options.filter((arg) => /^-[^-]/.test(arg)).map((arg) => arg.slice(1));
  const letters = [...clusters.join("")];
  // the last of -L, -H and -P wins, and -a includes -P
  const follows = letters.findLast((letter) => "LHPa".includes(letter)) === "L";
  return !follows && letters.some((letter) => "Rra".includes(letter));
}

/** The Test library source one simple command copies as a link, else undefined. */
function linkedSource({ words }) {
  const args = cpArgs(words);
  if (args === undefined || !keepsLinks(args)) return undefined;
  // the last operand is the destination
  const operands = args.filter((arg) => !arg.startsWith("-"));
  return operands.slice(0, -1).find((operand) => LIBRARY.test(operand));
}

/** Why the hook refuses `command`, a Bash command line; undefined when it may run. */
export function libraryCopyRefusal(command) {
  const source = shellCommands(command)
    .map(linkedSource)
    .find((found) => found !== undefined);
  if (source === undefined) return undefined;
  return `this copies ${source} as a symlink in a worktree, so a write to the copy changes the real Test library. Copy what it points to: \`cp -RL assets/test-library <destination>\`.`;
}

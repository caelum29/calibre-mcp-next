// Reads the PR body out of a `gh pr create` or `gh pr edit` command, so guard-git can run CI's body
// check before the body reaches GitHub (#266). A body file's variables are expanded from the command
// and the hook's environment; every body flag it cannot read before the command runs is `unchecked` (#279).
import { basename, isAbsolute, join, resolve } from "node:path";
import { blankQuoted, expandWord, variablesAfter, wordAt, wordsAt } from "./shell-words.mjs";

// a command starts the command line or follows ; & | ( or a newline
const COMMAND_START = String.raw`(?:^|[;&|(\n])\s*`;
const GH_PR = new RegExp(String.raw`${COMMAND_START}gh\s+pr\s+(?:create|edit)\b`);
// the gh command ends at the next separator outside quotes
const SEPARATOR = /[;&|\n]/;
const CHANGES_DIRECTORY = new RegExp(String.raw`${COMMAND_START}(?:cd|pushd)\b`);
const BODY_FLAG = /\s(--body-file|--body|-F|-b)(?=[\s=]|$)/;
const FILE_FLAGS = new Set(["--body-file", "-F"]);
// a `--body "$(cat <<'EOF' … EOF )"` heredoc, read as its text
const HEREDOC = /"\$\(cat\s+<<\s*(['"]?)(\w+)\1[ \t]*\n([\s\S]*?)\n\2[ \t]*\n\s*\)"(?=$|[\s;&|)])/y;
// > >> >| &> and n> write their target; >& duplicates a descriptor
const REDIRECT = /(?<![<>])\d*>>?\|?(?!&)/g;
const TEE = new RegExp(String.raw`${COMMAND_START}tee(?=[^\S\n])`, "g");
const COPY = new RegExp(String.raw`${COMMAND_START}(?:cp|(?:git\s+)?mv)(?=[^\S\n])`, "g");
const NO_VARIABLES = () => undefined;

/** The first `gh pr create` or `gh pr edit` in `command`, cut at its end, with what runs before it. */
function ghPrCall(command) {
  const blanked = blankQuoted(command);
  const found = GH_PR.exec(blanked);
  if (found === null) return undefined;
  const rest = blanked.slice(found.index + found[0].length);
  const separator = rest.search(SEPARATOR);
  const end = separator === -1 ? command.length : found.index + found[0].length + separator;
  return {
    args: command.slice(found.index, end),
    code: blanked.slice(found.index, end),
    before: command.slice(0, found.index),
  };
}

/** Where a match ends. */
const after = (match) => match.index + match[0].length;

/** The operands of a command: its words that are not options. */
const operands = (words) => words.filter((word) => !word.startsWith("-"));

/** A written word with its value, undefined when the hook cannot expand it. */
const target = (word, expand) => ({ word, value: expand(word) });

/** The paths a `cp`, `mv` or `git mv` may write: its destination, and each source's file name inside it. */
function copyTargets(words, expand) {
  if (words.length < 2) return [];
  const destination = target(words.at(-1), expand);
  const named = words.slice(0, -1).map((source) => {
    const name = expand(source);
    const value =
      destination.value === undefined || name === undefined ? undefined : join(destination.value, basename(name));
    return { word: source, value };
  });
  return [destination, ...named];
}

/** What a command before gh writes to: redirect targets, `tee` files, `cp`/`mv` destinations. */
function writtenTargets(before, expand) {
  const code = blankQuoted(before);
  const redirects = [...code.matchAll(REDIRECT)].flatMap((match) => wordsAt(before, after(match)).slice(0, 1));
  const tees = [...code.matchAll(TEE)].flatMap((match) => operands(wordsAt(before, after(match))));
  const copies = [...code.matchAll(COPY)].flatMap((match) =>
    copyTargets(operands(wordsAt(before, after(match))), expand),
  );
  return [...[...redirects, ...tees].map((word) => target(word, expand)), ...copies];
}

/** Whether a command before gh writes the body file at `path`. */
function writesBefore(path, { before, cwd, lookup }) {
  const expand = (word) => expandWord(word, lookup).value;
  const moves = CHANGES_DIRECTORY.test(blankQuoted(before));
  return writtenTargets(before, expand).some(({ word, value }) => {
    // a target the hook cannot place counts when its file name is the body's
    const placed = value !== undefined && !(moves && !isAbsolute(value));
    return placed
      ? resolve(cwd, value) === resolve(cwd, path)
      : basename(word.replaceAll(/["']/g, "")) === basename(path);
  });
}

/** The body file at `at` in the gh call: `{ file }`, or `{ unchecked }` with why it cannot be read now. */
function bodyFile(call, at, context) {
  const word = wordAt(call.args, at);
  if (word === "-") return { unchecked: "the body comes from stdin" };
  if (word === "") return { unchecked: "the body file flag has no file" };
  const lookup = variablesAfter(call.before, context.env);
  const expanded = expandWord(word, lookup);
  if (!("value" in expanded)) {
    const reason = `${word} uses ${expanded.unknown}, which the hook cannot expand`;
    return { unchecked: `${reason}: name the body file by its literal path` };
  }
  const path = expanded.value;
  if (!isAbsolute(path) && CHANGES_DIRECTORY.test(blankQuoted(call.before))) {
    return { unchecked: `the command changes directory before gh reads ${path}` };
  }
  const writes = writesBefore(path, { before: call.before, cwd: context.cwd, lookup });
  return writes ? { unchecked: `the command writes ${path} before gh runs` } : { file: path };
}

/** The literal body at `at` in the gh call: a heredoc or a word with no expansion, else `{ unchecked }`. */
function bodyText(call, at, flag) {
  HEREDOC.lastIndex = at;
  const heredoc = HEREDOC.exec(call.args);
  if (heredoc) return { text: heredoc[3] };
  const expanded = expandWord(wordAt(call.args, at), NO_VARIABLES);
  return "value" in expanded
    ? { text: expanded.value }
    : { unchecked: `${flag} holds text the shell expands, so the hook cannot read the body` };
}

/**
 * The body of the first `gh pr create` or `gh pr edit` in `command`: `{ file }` for a body file the hook
 * can read before the command runs (variables expanded from the command, then `env`), `{ text }` for a
 * literal body, `{ unchecked }` with the reason it cannot read the body, undefined only when the
 * command has no body flag.
 */
export function prBodyArgument(command, { cwd = process.cwd(), env = process.env } = {}) {
  const call = ghPrCall(command);
  if (call === undefined) return undefined;
  const found = BODY_FLAG.exec(call.code);
  if (found === null) return undefined;
  const end = found.index + found[0].length;
  const at = call.args[end] === "=" ? end + 1 : end + /^[^\S\n]*/.exec(call.args.slice(end))[0].length;
  return FILE_FLAGS.has(found[1]) ? bodyFile(call, at, { cwd, env }) : bodyText(call, at, found[1]);
}

// Reads the PR body out of a `gh pr create` or `gh pr edit` command, so guard-git can run CI's body
// check before the body reaches GitHub (#266). Only the forms an agent writes are read: a body file,
// a heredoc `--body`, and a quoted literal; anything the shell would expand is left unread.
import { basename, isAbsolute } from "node:path";

// the gh command starts the command or follows ; & | ( or a newline
const GH_PR = /(?:^|[;&|(\n])\s*gh\s+pr\s+(?:create|edit)\b/;
// the gh command ends at the next separator outside quotes
const SEPARATOR = /[;&|\n]/;
const CHANGES_DIRECTORY = /(?:^|[;&|(\n])\s*(?:cd|pushd)\b/;
// text the shell passes as words, not code: a heredoc inside `"$(cat …)"`, a heredoc body, a quoted string
const QUOTED =
  /"\$\(cat\s+<<\s*(['"]?)(\w+)\1[ \t]*\n[\s\S]*?\n\2[ \t]*\n\s*\)"|<<-?\s*(['"]?)(\w+)\3[^\n]*\n[\s\S]*?\n\s*\4(?=\n|$)|'[^']*'|"(?:[^"\\]|\\.)*"/g;
// an argument ends at whitespace, a separator, a closing parenthesis or the end
const END = String.raw`(?=$|[\s;&|)])`;
const BODY_FILE = new RegExp(String.raw`\s(?:--body-file|-F)\s+('[^']*'|"[^"]*"|[^\s;&|)'"]+)${END}`, "g");
const HEREDOC = new RegExp(
  String.raw`\s(?:--body|-b)\s+"\$\(cat\s+<<\s*(['"]?)(\w+)\1[ \t]*\n([\s\S]*?)\n\2[ \t]*\n\s*\)"${END}`,
  "g",
);
const SINGLE_QUOTED = new RegExp(String.raw`\s(?:--body|-b)\s+'([^']*)'${END}`, "g");
const DOUBLE_QUOTED = new RegExp(String.raw`\s(?:--body|-b)\s+"((?:[^"\\]|\\.)*)"${END}`, "g");
// inside double quotes the shell expands these, so the text is not the body gh receives
const EXPANDS = /(?<!\\)(?:\\\\)*[$`]/;

/** `command` with every quoted character turned into a space, so positions still match the command. */
const blankQuoted = (command) => command.replaceAll(QUOTED, (quoted) => " ".repeat(quoted.length));

/** The text of a double-quoted shell word, with the backslash escapes the shell removes undone. */
const unescapeDoubleQuoted = (text) => text.replaceAll("\\\n", "").replaceAll(/\\([$`"\\])/g, "$1");

/** A file argument without its quotes. */
const unquote = (word) => word.replace(/^(['"])(.*)\1$/s, "$2");

/** The first match of `pattern` in `args` whose flag stands outside quotes in the command. */
function flag(pattern, { args, code }) {
  // a match starts at the whitespace before its flag
  return [...args.matchAll(pattern)].find((match) => code[match.index + 1] !== " ");
}

/** The body a literal `--body` gives: a heredoc, a single-quoted or a double-quoted text, else undefined. */
function literalBody(call) {
  const heredoc = flag(HEREDOC, call);
  if (heredoc) return heredoc[3];
  const single = flag(SINGLE_QUOTED, call);
  if (single) return single[1];
  const double = flag(DOUBLE_QUOTED, call);
  return double && !EXPANDS.test(double[1]) ? unescapeDoubleQuoted(double[1]) : undefined;
}

/** Why a body file cannot be read before the command runs, else undefined. */
function unreadableBeforeRun(path, before) {
  if (before.includes(basename(path))) return `the command writes or names ${path} before gh runs`;
  const moves = !isAbsolute(path) && CHANGES_DIRECTORY.test(blankQuoted(before));
  return moves ? `the command changes directory before gh reads ${path}` : undefined;
}

/** The body file argument: the path, `unchecked` with the reason it cannot be read now, or undefined for stdin. */
function bodyFile(match, before) {
  const path = unquote(match[1]);
  if (path === "-") return undefined;
  const reason = unreadableBeforeRun(path, before);
  return reason === undefined ? { file: path } : { unchecked: reason };
}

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

/**
 * The body of the first `gh pr create` or `gh pr edit` in `command`: `{ file }` for a body file (not
 * stdin), `{ text }` for a literal body, `{ unchecked }` with the reason a body file cannot be read
 * before the command runs, undefined when the command has no body the hook can read.
 */
export function prBodyArgument(command) {
  const call = ghPrCall(command);
  if (call === undefined) return undefined;
  const file = flag(BODY_FILE, call);
  if (file) return bodyFile(file, call.before);
  const text = literalBody(call);
  return text === undefined ? undefined : { text };
}

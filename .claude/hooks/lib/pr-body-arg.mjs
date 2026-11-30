// Reads the PR body out of a `gh pr create` or `gh pr edit` command, so guard-git can run CI's body
// check before the body reaches GitHub (#266). Only the forms an agent writes are read: a body file,
// a heredoc `--body`, and a quoted literal; anything the shell would expand is left unread.

// the gh command starts the command or follows ; && || | or a newline
const GH_PR = /(?:^|[;&|\n])\s*gh\s+pr\s+(?:create|edit)\b/;
// an argument ends at whitespace, a separator, a closing parenthesis or the end
const END = String.raw`(?=$|[\s;&|)])`;
const BODY_FILE = new RegExp(String.raw`\s(?:--body-file|-F)\s+('[^']*'|"[^"]*"|[^\s;&|)'"]+)${END}`);
const HEREDOC = new RegExp(
  String.raw`\s(?:--body|-b)\s+"\$\(cat\s+<<\s*(['"]?)(\w+)\1[ \t]*\n([\s\S]*?)\n\2[ \t]*\n\s*\)"${END}`,
);
const SINGLE_QUOTED = new RegExp(String.raw`\s(?:--body|-b)\s+'([^']*)'${END}`);
const DOUBLE_QUOTED = new RegExp(String.raw`\s(?:--body|-b)\s+"((?:[^"\\]|\\.)*)"${END}`);
// inside double quotes the shell expands these, so the text is not the body gh receives
const EXPANDS = /(?<!\\)(?:\\\\)*[$`]/;

/** The text of a double-quoted shell word, with the backslash escapes the shell removes undone. */
const unescapeDoubleQuoted = (text) => text.replaceAll("\\\n", "").replaceAll(/\\([$`"\\])/g, "$1");

/** A file argument without its quotes. */
const unquote = (word) => word.replace(/^(['"])(.*)\1$/s, "$2");

/** The body a literal `--body` gives: a heredoc, a single-quoted or a double-quoted text, else undefined. */
function literalBody(args) {
  const heredoc = HEREDOC.exec(args);
  if (heredoc) return heredoc[3];
  const single = SINGLE_QUOTED.exec(args);
  if (single) return single[1];
  const double = DOUBLE_QUOTED.exec(args);
  return double && !EXPANDS.test(double[1]) ? unescapeDoubleQuoted(double[1]) : undefined;
}

/**
 * The body of the first `gh pr create` or `gh pr edit` in `command`: `{ file }` for a body file (not
 * stdin), `{ text }` for a literal body, undefined when the command has none the hook can read.
 */
export function prBodyArgument(command) {
  const start = command.search(GH_PR);
  if (start === -1) return undefined;
  const args = command.slice(start);
  const file = BODY_FILE.exec(args);
  if (file) {
    const path = unquote(file[1]);
    return path === "-" ? undefined : { file: path };
  }
  const text = literalBody(args);
  return text === undefined ? undefined : { text };
}

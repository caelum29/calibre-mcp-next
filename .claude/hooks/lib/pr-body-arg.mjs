// Reads the PR body out of a `gh pr create` or `gh pr edit` command, so guard-git can run CI's body
// check before the body reaches GitHub (#266). A body file's variables are expanded from the command
// and the hook's environment; every body flag it cannot read before the command runs is `unchecked` (#279).
// A quoted heredoc the command writes to the body file is the body's exact text, so it is read as one (#346).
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
// `cat … <<'X' …` up to its closing line; a quoted X expands nothing. The rest of the line must be one `> FILE`
const QUOTED_HEREDOC = /cat([^\n<]*)<<[ \t]*(['"])(\w+)\2([^\n]*)\n([\s\S]*?)\n\3(?=\n|$)/g;
// the write runs for certain only when it starts its own line or follows `;`, outside a comment, block or
// parentheses; after another heredoc on its line its text starts later than the line below
const OWN_COMMAND = /(?:^|[;\n])\s*$/;
const NOT_ALONE = /[&|\\]\s*$|(?:#|<<)[^\n]*$/;
const CLOSED_SUBSTITUTION = /\$\([^()]*\)/g;
const BLOCK = new RegExp(String.raw`\(|${COMMAND_START}(?:\{|(?:if|for|while|until|case|select|function)\b)`);
// what may run between the heredoc and gh, so that nothing edits the file unseen: git commands
const GIT_OR_NOTHING = /^\s*(?:git\s.*)?$/;
// a git command's output may be piped into `tail` or `head` with options only: no file to read, no redirect
const TAIL_OR_HEAD_FILTER = /^\s*(?:tail|head)(?:\s+-\w+(?:\s+\d+)?)*\s*$/;
// `cat … <<EOF` with an unquoted delimiter, up to the end of its line
const UNQUOTED_HEREDOC = /cat([^\n<]*)<<[ \t]*(\w+)([^\n]*)\n/g;
const SUBSTITUTION = /\$\(|[<>]\(|`/;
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
    // up to `gh` itself: the match can start before a heredoc, whose blanked body reads as spaces
    before: command.slice(0, found.index + found[0].indexOf("gh")),
  };
}

/** Where a match ends. */
const after = (match) => match.index + match[0].length;

/** Whether `commands` change directory, so a relative path after them is unknown. */
const changesDirectory = (commands) => CHANGES_DIRECTORY.test(blankQuoted(commands));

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

/** How many times a command before gh writes the body file at `path`. */
function countWrites(path, { before, cwd, lookup }) {
  const expand = (word) => expandWord(word, lookup).value;
  const moves = changesDirectory(before);
  return writtenTargets(before, expand).filter(({ word, value }) => {
    // a target the hook cannot place counts when its file name is the body's
    const placed = value !== undefined && !(moves && !isAbsolute(value));
    return placed
      ? resolve(cwd, value) === resolve(cwd, path)
      : basename(word.replaceAll(/["']/g, "")) === basename(path);
  }).length;
}

/** Whether the command surely runs what follows `head`: no `&&`, `||`, pipe, comment, block or subshell decides it. */
function surelyRuns(head) {
  const code = blankQuoted(head).replaceAll(CLOSED_SUBSTITUTION, "");
  return OWN_COMMAND.test(head) && !NOT_ALONE.test(head) && !BLOCK.test(code);
}

/** `text` without quotes and braces, so `"${F}"` and `$F` compare equal. */
const bare = (text) => text.replaceAll(/["'{}]/g, "");

/** Whether `pieces`, commands alternating with the separators between them, hold only git commands and `tail`/`head` filters piped from one. */
function onlyGitAndFilters(pieces) {
  let afterGit = false;
  for (const [at, piece] of pieces.entries()) {
    if (at % 2 === 1) continue; // odd indexes are separators
    const piped = pieces[at - 1] === "|";
    const filter = piped && afterGit && TAIL_OR_HEAD_FILTER.test(piece);
    if (!filter && !GIT_OR_NOTHING.test(piece)) return false;
    afterGit = filter || /\S/.test(piece);
  }
  return true;
}

/** Whether `between`, what runs from the heredoc to gh, may edit the file: a command other than git, a substitution, or its name. */
function mayEdit(between, names) {
  // `2>&1` is no separator; the capture keeps each separator between its commands
  const pieces = blankQuoted(between)
    .replaceAll(/>&\d/g, "")
    .split(/([;&|\n]+)/);
  return (
    SUBSTITUTION.test(between) || !onlyGitAndFilters(pieces) || names.some((name) => bare(between).includes(bare(name)))
  );
}

/** The word of the one `> FILE` that `rest`, a heredoc line without `cat` and its delimiter, holds, else undefined. */
function onlyRedirect(rest) {
  const at = /^>[ \t]*/.exec(rest)?.[0].length;
  const word = at === undefined ? "" : wordAt(rest, at);
  return word !== "" && at + word.length === rest.length ? word : undefined;
}

/** The text of the quoted heredoc that surely writes the body file (`word`, at `path`) before gh, else undefined. */
function heredocWritten({ path, word }, { before, cwd, lookup }) {
  const code = blankQuoted(before);
  for (const match of before.matchAll(QUOTED_HEREDOC)) {
    const head = before.slice(0, match.index);
    const written = onlyRedirect(`${match[1]} ${match[4]}`.trim());
    // a blank in `code` is text of a quote or of another heredoc
    if (written === undefined || code[match.index] !== "c" || !surelyRuns(head)) continue;
    if (mayEdit(before.slice(after(match)), [basename(path), written, word])) continue;
    // no assignment runs after the heredoc, so the variables at gh are the ones at the write
    const { value } = expandWord(written, lookup);
    const placed = value !== undefined && (isAbsolute(value) || !changesDirectory(head));
    if (placed && resolve(cwd, value) === resolve(cwd, path)) return match[5];
  }
  return undefined;
}

/** Whether the one write of the body file at `path` is a `cat … <<EOF` heredoc whose delimiter is unquoted: its delimiter, else undefined. */
function unquotedDelimiter({ path }, { before, cwd, lookup }) {
  for (const match of before.matchAll(UNQUOTED_HEREDOC)) {
    const written = onlyRedirect(`${match[1]} ${match[3]}`.trim());
    if (written === undefined) continue;
    const { value } = expandWord(written, lookup);
    if (value !== undefined && resolve(cwd, value) === resolve(cwd, path)) return match[2];
  }
  return undefined;
}

/** Why the one write of `path` cannot be read: an unquoted heredoc is named with its fix. */
function unreadableWrite(path, run) {
  const reason = `the command writes ${path} before gh runs`;
  const delimiter = unquotedDelimiter({ path }, run);
  if (delimiter === undefined) return reason;
  return `${reason} from an unquoted heredoc: quote its delimiter (<<'${delimiter}') so the shell leaves the body as written`;
}

/**
 * The body file at `at` in the gh call: `{ file }`, `{ text }` when a quoted heredoc writes it first, or
 * `{ unchecked }` with why it cannot be read now.
 */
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
  if (!isAbsolute(path) && changesDirectory(call.before)) {
    return { unchecked: `the command changes directory before gh reads ${path}` };
  }
  const run = { before: call.before, cwd: context.cwd, lookup };
  const writes = countWrites(path, run);
  if (writes === 0) return { file: path };
  const text = writes === 1 ? heredocWritten({ path, word }, run) : undefined;
  if (text !== undefined) return { text };
  return { unchecked: writes === 1 ? unreadableWrite(path, run) : `the command writes ${path} before gh runs` };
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
 * literal body or the quoted heredoc the command writes to the body file, `{ unchecked }` with the reason
 * it cannot read the body, undefined only when the command has no body flag.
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

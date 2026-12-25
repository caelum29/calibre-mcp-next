// Splits a Bash command into its simple commands as far as a hook can without running it: each
// one's words with the quotes taken off, and the files it takes through `<`. Commands inside
// substitutions count too; a quoted heredoc body is text, so it gives none (#723). shell-words.mjs
// reads the words of one known command where it stands; this one walks the whole command.

const DELIMITER = /(?:'[^']*'|"[^"]*"|\\.|[^\s;&|()<>'"\\])+/y;
// the redirections, longest first, with what the next word then is
const REDIRECTS = [
  { operator: "<<<", next: "skip" },
  { operator: "<<", next: "heredoc" },
  { operator: "<>", next: "input" },
  { operator: "<&", next: "skip" },
  { operator: "&>", next: "skip" },
  { operator: ">&", next: "skip" },
  { operator: ">>", next: "skip" },
  { operator: ">|", next: "skip" },
  { operator: "<", next: "input" },
  { operator: ">", next: "skip" },
];
const SEPARATORS = new Set([";", "&", "|", "(", ")"]);

// commands and reserved words that run the command named after them
export const RUNNERS = new Set([
  "sudo",
  "command",
  "builtin",
  "exec",
  "env",
  "nohup",
  "nice",
  "timeout",
  "xargs",
  "stdbuf",
]);
export const RESERVED = new Set(["if", "then", "else", "elif", "do", "while", "until", "time", "!", "{"]);
export const ASSIGNMENT = /^\w+\+?=/;

/** A command word without the path it is run by. */
export const nameOf = (word = "") => word.slice(word.lastIndexOf("/") + 1);

/** `text` as a regular expression that matches it literally. */
export const literal = (text) => text.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);

/** Adds `text` to the word being read. */
function append(state, text) {
  state.word = (state.word ?? "") + text;
}

function endWord(state) {
  if (state.word === undefined) return;
  if (state.next === "word") state.words.push(state.word);
  if (state.next === "input") state.inputs.push(state.word);
  state.word = undefined;
  state.next = "word";
}

function endCommand(source, state) {
  endWord(state);
  const { words, inputs } = state;
  if (words.length > 0 || inputs.length > 0) source.commands.push({ words, inputs });
  Object.assign(state, { words: [], inputs: [], next: "word" });
}

/** Reads the commands of a substitution that opens with `length` characters and ends at `closer`. */
function substitution(source, state, { length, closer }) {
  source.at += length;
  scan(source, closer);
  append(state, "$()");
}

/** Reads text where only escapes and substitutions count: a double-quoted string, or a heredoc body. */
function expanding(source, state, closer) {
  append(state, "");
  while (source.at < source.text.length && source.text[source.at] !== closer) {
    const char = source.text[source.at];
    const next = source.text[source.at + 1] ?? "";
    if (char === "\\" && /[$`"\\\n]/.test(next)) {
      append(state, next.trim());
      source.at += 2;
    } else if (char === "$" && next === "(") substitution(source, state, { length: 2, closer: ")" });
    else if (char === "`") substitution(source, state, { length: 1, closer: "`" });
    else {
      append(state, char);
      source.at += 1;
    }
  }
  source.at += 1;
}

/** Skips the bodies of the heredocs opened on the line that just ended; an unquoted one still runs its substitutions. */
function heredocBodies(source) {
  for (const { delimiter, quoted } of source.heredocs.splice(0)) {
    const closing = new RegExp(String.raw`^[\t ]*${literal(delimiter)}[\t ]*(?=[)\x60]|$)`, "gm");
    closing.lastIndex = source.at;
    const found = closing.exec(source.text);
    // with no closing line it was no heredoc, as in `$((1<<n))`: what follows stays code
    if (found === null) continue;
    const body = source.text.slice(source.at, found.index);
    if (!quoted) expanding({ ...source, text: body, at: 0, heredocs: [] }, {}, "");
    source.at = closing.lastIndex;
  }
}

function redirect(source, state, { operator, next }) {
  // the `2` of `2>file` is a file descriptor, not a word
  if (/^\d+$/.test(state.word ?? "")) state.word = undefined;
  endWord(state);
  source.at += operator.length;
  if (next !== "heredoc") {
    state.next = next;
    return;
  }
  DELIMITER.lastIndex = source.at + /^-?[\t ]*/.exec(source.text.slice(source.at))[0].length;
  const word = DELIMITER.exec(source.text)?.[0];
  if (word === undefined) return;
  source.heredocs.push({ delimiter: word.replaceAll(/['"\\]/g, ""), quoted: /['"\\]/.test(word) });
  source.at = DELIMITER.lastIndex;
}

/** Reads a quote or an escape at `source.at`; false when there is none. */
function readQuoted(source, state) {
  const { text, at } = source;
  if (text[at] === "\\") {
    if (text[at + 1] !== "\n") append(state, text[at + 1] ?? "");
    source.at += 2;
  } else if (text[at] === "'") {
    const end = text.indexOf("'", at + 1);
    append(state, text.slice(at + 1, end === -1 ? undefined : end));
    source.at = end === -1 ? text.length : end + 1;
  } else if (text[at] === '"') {
    source.at += 1;
    expanding(source, state, '"');
  } else return false;
  return true;
}

/** Reads a substitution or a redirection at `source.at`; false when there is none. */
function readOperator(source, state) {
  const two = source.text.slice(source.at, source.at + 2);
  if (two === "$(" || two === "<(" || two === ">(") substitution(source, state, { length: 2, closer: ")" });
  else if (two.startsWith("`")) substitution(source, state, { length: 1, closer: "`" });
  // `$'…'` and `$"…"` are quotes
  else if (two === "$'" || two === '$"') source.at += 1;
  else {
    const found = REDIRECTS.find((each) => source.text.startsWith(each.operator, source.at));
    if (found === undefined) return false;
    redirect(source, state, found);
  }
  return true;
}

/** Reads what ends a word or a command, a comment, or one plain character. */
function readPlain(source, state) {
  const char = source.text[source.at];
  if (char === "#" && state.word === undefined) {
    const end = source.text.indexOf("\n", source.at);
    source.at = end === -1 ? source.text.length : end;
    return;
  }
  source.at += 1;
  if (char === "\n") {
    endCommand(source, state);
    heredocBodies(source);
  } else if (SEPARATORS.has(char)) endCommand(source, state);
  else if (/\s/.test(char)) endWord(state);
  else append(state, char);
}

/** Reads commands from `source.at` up to the `closer` that ends them, or to the end. */
function scan(source, closer) {
  const state = { words: [], inputs: [], word: undefined, next: "word" };
  let depth = 0;
  while (source.at < source.text.length) {
    const char = source.text[source.at];
    if (char === closer && depth === 0) break;
    if (char === "(") depth += 1;
    if (char === ")") depth -= 1;
    if (!readQuoted(source, state) && !readOperator(source, state)) readPlain(source, state);
  }
  endCommand(source, state);
  source.at += 1;
}

/** The simple commands `text` runs, each as `{ words, inputs }`, the ones in substitutions included. */
export function shellCommands(text) {
  const source = { text, at: 0, commands: [], heredocs: [] };
  scan(source, "");
  return source.commands;
}

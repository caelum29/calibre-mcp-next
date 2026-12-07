// Reads shell words out of a Bash command as far as a hook can without running it: quotes, escapes,
// and `$VAR`/`${VAR}` from the command's own assignments or the hook's environment (#279). Anything
// else the shell would expand is reported as unknown, never guessed.

const blank = (text) => " ".repeat(text.length);
// a heredoc: its delimiter line stays code, its body and closing line are text
const HEREDOC_BODY = /(<<-?\s*(['"]?)(\w+)\2[^\n]*\n)[\s\S]*?\n\s*\3(?=\n|$)/g;
const QUOTED = /'[^']*'|"(?:[^"\\]|\\[\s\S])*"/g;

/** `command` with every heredoc body turned into spaces, so positions still match. */
export function blankHeredocs(command) {
  return command.replaceAll(HEREDOC_BODY, (heredoc, head) => head + blank(heredoc.slice(head.length)));
}

/** `command` with every quoted character and heredoc body turned into a space, so positions still match. */
export function blankQuoted(command) {
  return blankHeredocs(command).replaceAll(QUOTED, blank);
}

// a word's pieces: quoted text, a substitution without nested parentheses, an escape, a bare character
const WORD = /(?:'[^']*'|"(?:[^"\\]|\\[\s\S])*"|\$\([^()]*\)|`[^`]*`|\\[\s\S]|[^\s;&|()<>'"\\`])+/y;
const PIECE = /'([^']*)'|"((?:[^"\\]|\\.)*)"|\\(.)|([^'"\\]+)/gs;
// inside double quotes or bare text: an escape, a variable, a special parameter or substitution (captured: unexpandable), literal text
const TOKEN = /\\([$`"\\\n])|\$\{([A-Za-z_]\w*)\}|\$([A-Za-z_]\w*)|(\$[\d$?!#@*({-]|`)|[^\\$`]+|[\\$]/g;
const SUBSTITUTION = /^(?:\$\(|`)$/;
// a bare ~ that starts a word and ends it or a path's first part is $HOME
const TILDE = /^~(?=\/|$)/;

/** The shell word that starts at `index` in `text`, or "" when none does. */
export function wordAt(text, index) {
  WORD.lastIndex = index;
  return WORD.exec(text)?.[0] ?? "";
}

/** The words from `index` on, up to the end of the simple command. */
export function wordsAt(text, index) {
  const words = [];
  let at = index + /^[^\S\n]*/.exec(text.slice(index))[0].length;
  for (let word = wordAt(text, at); word !== ""; word = wordAt(text, at)) {
    words.push(word);
    at += word.length;
    at += /^[^\S\n]*/.exec(text.slice(at))[0].length;
  }
  return words;
}

/** The value of `text` (double-quoted or bare), or `{ unknown }` naming what the hook cannot expand. */
function expandText(text, lookup) {
  let value = "";
  for (const [token, escaped, braced, name, unexpandable] of text.matchAll(TOKEN)) {
    const variable = braced ?? name;
    if (escaped !== undefined) value += escaped === "\n" ? "" : escaped;
    else if (variable !== undefined) {
      const known = lookup(variable);
      if (known === undefined) return { unknown: token };
      value += known;
    } else if (unexpandable === undefined) value += token;
    // a literal run of any length is itself (#421); only a `$` form or a backtick is unknown
    else if (SUBSTITUTION.test(unexpandable)) return { unknown: "a command substitution" };
    else return { unknown: unexpandable };
  }
  return value;
}

/**
 * The value the shell gives `word`, with a leading `~` and its variables read through `lookup` (undefined: unknown), or
 * `{ unknown }` naming the first part the hook cannot expand.
 */
export function expandWord(word, lookup) {
  const home = TILDE.test(word) ? lookup("HOME") : "";
  if (home === undefined) return { unknown: "~" };
  let value = home;
  for (const [, single, double, escaped, bare] of word.replace(TILDE, "").matchAll(PIECE)) {
    const text = single ?? escaped ?? expandText(double ?? bare, lookup);
    if (typeof text !== "string") return text;
    value += text;
  }
  return { value };
}

// an assignment starts a command, maybe after `export`
const ASSIGNMENT = /(?:^|[;&|(\n])\s*(?:export\s+)?([A-Za-z_]\w*)=/g;
// what follows an assignment that stands alone: the end, or a separator
const STANDS_ALONE = /^[^\S\n]*(?:$|[;&|\n)])/;

/**
 * Looks up a variable as it stands after `before` runs: the last assignment `before` makes on its own
 * (`F=…;`, `F=… &&`, `export F=…`), else `env`. A value the hook cannot expand is undefined, and so is
 * a variable set nowhere.
 */
export function variablesAfter(before, env) {
  const assigned = new Map();
  const lookup = (name) => (assigned.has(name) ? assigned.get(name) : env[name]);
  for (const match of blankQuoted(before).matchAll(ASSIGNMENT)) {
    const start = match.index + match[0].length;
    const word = wordAt(before, start);
    const rest = before.slice(start + word.length);
    // `F=x cmd` sets F for cmd only; `F=$(…)x` is a value the hook cannot read
    if (STANDS_ALONE.test(rest)) assigned.set(match[1], expandWord(word, lookup).value);
    else if (!/^\s/.test(rest)) assigned.set(match[1], undefined);
  }
  return lookup;
}

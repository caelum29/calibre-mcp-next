// Refuses an agent's read of an env file, `.env` or `.env.<suffix>` but not `.env.example`: what it
// prints lands in the transcript, keys and passwords included (#723, after #514). Only the names of
// its variables may be listed. It stops accidental reads; it is not a security boundary.
import { shellCommands } from "./shell-commands.mjs";

const NAMES_PATTERN = "^[A-Z_]*=";
// the file system here ignores case, so `.ENV` opens `.env`
const ENV_FILE = /^\.env(?:\..+)?$/i;
const EXAMPLE = /^\.env\.example/i;
const GLOB = /[*?[{]/;
const BRACES = /\{([^{}]*,[^{}]*)\}/;
const WILDCARD = /(\*|\?|\[[^\]]*\])/;

const READERS = new Set(["cat", "sed", "grep", "rg", "head", "tail", "awk", "less", "more", "source", "."]);
// commands and reserved words that run the reader named after them
const RUNNERS = new Set(["sudo", "command", "builtin", "exec", "env", "nohup", "nice", "timeout", "xargs", "stdbuf"]);
const RESERVED = new Set(["if", "then", "else", "elif", "do", "while", "until", "time", "!", "{"]);
const ASSIGNMENT = /^\w+\+?=/;

// readers whose first operand is a pattern or a script, not a file: `short` and `long` are the
// options that take a value, `scripts` give the pattern instead, `files` name a file that is read
const SCRIPTED = {
  grep: {
    short: "efmABCdD",
    long: ["--regexp", "--file", "--max-count", "--context", "--include", "--exclude", "--exclude-dir"],
    scripts: ["-e", "-f", "--regexp", "--file"],
    files: ["-f", "--file", "--include"],
  },
  rg: {
    short: "defgtTmABCMEjr",
    long: ["--regexp", "--file", "--glob", "--iglob", "--type", "--type-not", "--max-count", "--max-depth"],
    scripts: ["-e", "-f", "--regexp", "--file"],
    files: ["-f", "--file", "-g", "--glob", "--iglob"],
  },
  sed: {
    short: "efl",
    long: ["--expression", "--file"],
    scripts: ["-e", "-f", "--expression", "--file"],
    files: ["-f", "--file"],
  },
  awk: {
    short: "fFv",
    long: ["--file", "--field-separator", "--assign"],
    scripts: ["-f", "--file"],
    files: ["-f", "--file"],
  },
};

const isEnvFile = (name) => ENV_FILE.test(name) && name.toLowerCase() !== ".env.example";

/** Every name a `{a,b}` pattern stands for. */
function braces(pattern) {
  const found = BRACES.exec(pattern);
  if (found === null) return [pattern];
  const [head, tail] = [pattern.slice(0, found.index), pattern.slice(found.index + found[0].length)];
  return found[1].split(",").flatMap((part) => braces(head + part + tail));
}

/** A part of a split glob as a regular expression: the odd ones are wildcards. */
function globPart(part, at) {
  if (at % 2 === 0) return part.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
  return part === "*" ? ".*" : ".";
}

/** Whether `path`, a file name or a glob, stands for an env file; a `!` glob leaves files out. */
function targetsEnv(path) {
  return braces(path).some((alternative) => {
    if (alternative.startsWith("!")) return false;
    const name = alternative.slice(alternative.lastIndexOf("/") + 1);
    if (!GLOB.test(name)) return isEnvFile(name);
    // `.env.prod*` names env files by its start
    if (name.toLowerCase().startsWith(".env.")) return !EXAMPLE.test(name);
    const glob = new RegExp(`^${name.split(WILDCARD).map(globPart).join("")}$`, "i");
    return /env/i.test(name) && [".env", ".env.local"].some((file) => glob.test(file));
  });
}

/** The options of `args` with their values, and the operands. */
function parseArgs(args, { short, long }) {
  const options = [];
  const operands = [];
  for (let at = 0; at < args.length; at += 1) {
    const arg = args[at];
    if (arg === "--") return { options, operands: [...operands, ...args.slice(at + 1)] };
    if (arg.startsWith("--")) {
      const [flag, ...value] = arg.split("=");
      if (value.length > 0) options.push([flag, value.join("=")]);
      else options.push([flag, long.includes(flag) ? args[(at += 1)] : undefined]);
    } else if (arg.startsWith("-") && arg.length > 1) {
      // in `-rne x` the first letter that takes a value takes the rest, or the next word
      const found = [...arg].findIndex((letter, index) => index > 0 && short.includes(letter));
      if (found === -1) options.push([arg, undefined]);
      else options.push([`-${arg[found]}`, arg.slice(found + 1) || args[(at += 1)]]);
    } else operands.push(arg);
  }
  return { options, operands };
}

/** The arguments of a reader call that it reads as files, or as globs over files. */
function inputArgs({ reader, args }) {
  const spec = SCRIPTED[reader];
  if (spec === undefined) return args;
  const { options, operands } = parseArgs(args, spec);
  const scripted = options.some(([flag]) => spec.scripts.includes(flag));
  const named = options.filter(([flag]) => spec.files.includes(flag)).map(([, value]) => value ?? "");
  return [...named, ...operands.slice(scripted ? 0 : 1)];
}

const nameOf = (word = "") => word.slice(word.lastIndexOf("/") + 1);

/** The reader `words` run and its arguments, past assignments, reserved words and runners. */
function readerCall(words) {
  let at = words.findIndex((word) => !ASSIGNMENT.test(word) && !RESERVED.has(word));
  if (RUNNERS.has(nameOf(words[at]))) at = words.findIndex((word, index) => index > at && READERS.has(nameOf(word)));
  const reader = nameOf(words[at]);
  return at !== -1 && READERS.has(reader) ? { reader, args: words.slice(at + 1) } : undefined;
}

/** The one allowed read: exactly `grep -o '^[A-Z_]*=' <file>` prints names and no value. */
function listsNamesOnly({ reader, args }) {
  return reader === "grep" && args.length === 3 && args[0] === "-o" && args[1] === NAMES_PATTERN;
}

/** The env file one simple command reads, else undefined. */
function commandRead({ words, inputs }) {
  // `< .env` alone prints the file in zsh
  if (words.length === 0) return inputs.find(targetsEnv);
  const call = readerCall(words);
  if (call === undefined) return undefined;
  if (listsNamesOnly(call) && inputs.length === 0) return undefined;
  return [...inputArgs(call), ...inputs].find(targetsEnv);
}

/** The env file a tool call reads, else undefined. */
function toolRead(tool, { command = "", file_path: file, path, glob = "" }) {
  if (tool === "Read") return [file ?? ""].find(targetsEnv);
  // Grep takes several globs, split at blanks and at commas outside braces
  const globs = glob.match(/(?:\{[^}]*\}|[^\s,{}])+/g) ?? [];
  if (tool === "Grep") return [path ?? "", ...globs].find(targetsEnv);
  return shellCommands(command)
    .map(commandRead)
    .find((found) => found !== undefined);
}

/** Why the hook refuses a PreToolUse `input` that would put an env file's values in the transcript. */
export function envReadRefusal({ tool_name: tool, tool_input: toolInput = {} }) {
  const read = toolRead(tool, toolInput);
  if (read === undefined) return undefined;
  const file = GLOB.test(read) ? ".env" : read;
  const word = /\s/.test(file) ? `"${file}"` : file;
  return `${read} holds keys and passwords: what a read prints of them lands in the transcript. To see which variables it sets, run \`grep -o '${NAMES_PATTERN}' ${word}\`.`;
}

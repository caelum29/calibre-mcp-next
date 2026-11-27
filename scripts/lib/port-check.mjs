// Compares the assertions of old tests with the ported tests (ADR-0017, #101): a port may reformat and
// lint-fix, but every old assertion must still be there. Assertions are compared as token streams, so
// line breaks, quote style, trailing commas and arrow-parameter parens do not count as a change.

const WORD = /[\w$]/;
const SPACE = /\s/;
const CLOSERS = new Set([")", "]", "}"]);
const DEPTH = { "(": 1, "[": 1, "{": 1, ")": -1, "]": -1, "}": -1 };
// After these words a `/` starts a regex literal, not a division.
const REGEX_AFTER_WORD = new Set(["return", "typeof", "in", "of", "case", "void", "await"]);

function readWhile(test) {
  return (text, start) => {
    let i = start;
    while (i < text.length && test.test(text.charAt(i))) i += 1;
    return i;
  };
}

function readUntil(marker) {
  return (text, start) => {
    const end = text.indexOf(marker, start + 2);
    return end === -1 ? text.length : end + marker.length;
  };
}

function readQuoted(text, start) {
  const quote = text.charAt(start);
  let i = start + 1;
  while (i < text.length && text.charAt(i) !== quote && text.charAt(i) !== "\n") {
    i += text.charAt(i) === "\\" ? 2 : 1;
  }
  return i + 1;
}

// `${…}` may hold braces of its own; strings inside it are not scanned, which test code rarely needs.
function readTemplate(text, start) {
  let i = start + 1;
  let braces = 0;
  while (i < text.length) {
    const char = text.charAt(i);
    if (char === "\\") i += 1;
    else if (braces === 0 && char === "`") return i + 1;
    else if (char === "$" && text.charAt(i + 1) === "{") braces += 1;
    else if (braces > 0 && char === "{") braces += 1;
    else if (braces > 0 && char === "}") braces -= 1;
    i += char === "$" && text.charAt(i + 1) === "{" ? 2 : 1;
  }
  return i;
}

function readRegex(text, start) {
  let i = start + 1;
  let inClass = false;
  while (i < text.length && text.charAt(i) !== "\n" && (inClass || text.charAt(i) !== "/")) {
    const char = text.charAt(i);
    if (char === "[") inClass = true;
    else if (char === "]") inClass = false;
    i += char === "\\" ? 2 : 1;
  }
  return readWhile(/[a-z]/i)(text, i + 1);
}

const READERS = {
  space: readWhile(SPACE),
  lineComment: readUntil("\n"),
  blockComment: readUntil("*/"),
  string: readQuoted,
  template: readTemplate,
  regex: readRegex,
  word: readWhile(WORD),
  punct: (_text, start) => start + 1,
};

function regexAllowed(previous) {
  if (previous === undefined) return true;
  if (previous.kind === "word") return REGEX_AFTER_WORD.has(previous.value);
  return previous.kind === "punct" && !CLOSERS.has(previous.value);
}

function kindAt(text, i, previous) {
  const pair = text.slice(i, i + 2);
  const char = text.charAt(i);
  if (SPACE.test(char)) return "space";
  if (pair === "//") return "lineComment";
  if (pair === "/*") return "blockComment";
  if (char === "'" || char === '"') return "string";
  if (char === "`") return "template";
  if (char === "/" && regexAllowed(previous)) return "regex";
  return WORD.test(char) ? "word" : "punct";
}

/** The tokens that carry meaning, each marked when a line break comes before it. */
function significantTokens(text) {
  const tokens = [];
  let newlineBefore = false;
  let i = 0;
  while (i < text.length) {
    const kind = kindAt(text, i, tokens.at(-1));
    const end = READERS[kind](text, i);
    const value = text.slice(i, end);
    if (kind === "space" || kind.endsWith("Comment")) newlineBefore ||= value.includes("\n");
    else tokens.push({ kind, value, start: i, end, newlineBefore });
    if (kind !== "space" && !kind.endsWith("Comment")) newlineBefore = false;
    i = end;
  }
  return tokens;
}

function isAssertionStart(tokens, k) {
  const token = tokens[k];
  const next = tokens[k + 1];
  return (
    token.kind === "word" &&
    (token.value === "expect" || token.value === "assert") &&
    (next?.value === "(" || next?.value === ".") &&
    tokens[k - 1]?.value !== "."
  );
}

// A statement ends at `;` or `,`, at a closer of the code around it, or at a line break that no
// `.` chain continues.
function endsStatement(token) {
  if (token.kind === "punct" && (token.value === ";" || token.value === ",")) return true;
  return token.newlineBefore && token.value !== "." && token.value !== "?";
}

function statementEnd(tokens, k) {
  let depth = 0;
  for (let j = k; j < tokens.length; j += 1) {
    const token = tokens[j];
    if (j > k && depth === 0 && endsStatement(token)) return j;
    depth += token.kind === "punct" ? (DEPTH[token.value] ?? 0) : 0;
    if (depth < 0) return j;
  }
  return tokens.length;
}

function requote(raw) {
  const body = raw.slice(1, -1).replaceAll(/\\(['"])/g, "$1");
  return `"${body.replaceAll('"', String.raw`\"`)}"`;
}

// The lint rewrites "a\\b" as String.raw`a\b` (prefer-string-raw); both become the same "a\\b" token.
function rawStringsAsLiterals(tokens) {
  const out = [];
  for (const token of tokens) {
    const raw = out.slice(-3).map(({ value }) => value);
    const isRaw = raw.join("") === "String.raw" && token.kind === "template" && !token.value.includes("${");
    if (!isRaw) {
      out.push(token);
      continue;
    }
    const body = token.value
      .slice(1, -1)
      .replaceAll("\\", String.raw`\\`)
      .replaceAll('"', String.raw`\"`);
    out.splice(-3, 3, { ...token, kind: "string", value: `"${body}"` });
  }
  return out;
}

/** The form two assertions are compared in: one token stream, spaced, without layout-only differences. */
function assertionKey(statement) {
  const tokens = rawStringsAsLiterals(statement);
  return tokens
    .filter((token, j) => !(token.value === "," && CLOSERS.has(tokens[j + 1]?.value ?? "")))
    .map((token) => (token.kind === "string" ? requote(token.value) : token.value))
    .join(" ")
    .replaceAll(/\( ([\w$]+) \) = >/g, "$1 = >");
}

function assertionsOf(file) {
  const tokens = significantTokens(file.text);
  const found = [];
  for (let k = 0; k < tokens.length; k += 1) {
    if (!isAssertionStart(tokens, k)) continue;
    const end = statementEnd(tokens, k);
    const statement = tokens.slice(k, end);
    const source = file.text.slice(tokens[k].start, statement.at(-1).end);
    found.push({
      path: file.path,
      line: file.text.slice(0, tokens[k].start).split("\n").length,
      text: source.replaceAll(/\s+/g, " "),
      key: assertionKey(statement),
    });
    k = end - 1;
  }
  return found;
}

/** Old assertions with no equal assertion in the ported tests, in old file and line order. */
export function missingAssertions(oldFiles, newFiles) {
  const budget = new Map();
  for (const { key } of newFiles.flatMap(assertionsOf)) budget.set(key, (budget.get(key) ?? 0) + 1);
  return oldFiles
    .flatMap(assertionsOf)
    .filter(({ key }) => {
      const left = budget.get(key) ?? 0;
      budget.set(key, left - 1);
      return left <= 0;
    })
    .map(({ path, line, text }) => ({ path, line, text }));
}

/** How many assertion statements the files hold, counted as missingAssertions counts them. */
export function countAssertions(files) {
  return files.flatMap(assertionsOf).length;
}

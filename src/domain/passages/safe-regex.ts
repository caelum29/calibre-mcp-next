// The one way a user-supplied regex is compiled (calibre-mcp #637; never a bare new RegExp on
// input). It refuses at once what backtracks exponentially in JavaScript's engine (a quantified
// group that holds a quantifier or an alternation, and backreferences) and long patterns; the
// RegexScanner port's time limit stops whatever polynomial backtracking is left. Pure.
import { err, ok, type Result } from "../kernel/result.js";
import { compileUserRegex } from "./user-regex.js";

/** A pattern that passed the guard, ready for the RegexScanner port. */
export type SafeRegex = { source: string; flags: string };

/** Why a pattern was refused. */
export interface InvalidPattern {
  code: "invalid_pattern";
  pattern: string;
  reason: string;
}

/** A regex that ran past the RegexScanner's time limit: it backtracks too much on this Book text. */
export interface PatternTimeout {
  code: "pattern_timeout";
  pattern: string;
  seconds: number;
}

const MAX_PATTERN_CHARS = 200;

// \1–\9 and \k<name>: a backreference makes matching NP-hard; nothing bounds it.
const BACKREFERENCE = /\\(?:[1-9]|k<)/;

/** A pattern refused for `reason`. */
const refuse = (pattern: string, reason: string) => err<InvalidPattern>({ code: "invalid_pattern", pattern, reason });

/** Compile a user's regex: case-insensitive and global, PCRE inline flags folded in. */
export function compileSafeRegex(pattern: string): Result<SafeRegex, InvalidPattern> {
  if (pattern.length > MAX_PATTERN_CHARS) return refuse(pattern, `it is longer than ${MAX_PATTERN_CHARS} characters`);
  const compiled = compileUserRegex(pattern);
  if (!compiled.regex) return refuse(pattern, compiled.error ?? "it does not compile");
  const { source, flags } = compiled.regex;
  if (BACKREFERENCE.test(withoutClasses(source))) return refuse(pattern, "it uses a backreference");
  if (hasNestedQuantifier(source)) {
    return refuse(
      pattern,
      "it has a nested quantifier or alternation inside a repeated group, which can backtrack for minutes",
    );
  }
  return ok({ source, flags: [...new Set(`g${flags}`)].sort().join("") });
}

/** `source` with escapes kept and character classes blanked, so `[(+]` is not syntax. */
function withoutClasses(source: string): string {
  return source.replaceAll(/\\.|\[(?:\\.|[^\]\\])*\]/g, (m) => (m.startsWith("[") ? "_" : m));
}

const QUANTIFIER = /^(?:[*+?]|\{\d+(?:,\d*)?\})/;

/** True when a group followed by a quantifier holds a quantifier or a `|` of its own. */
function hasNestedQuantifier(source: string): boolean {
  const plain = withoutClasses(source).replaceAll(/\\./g, "_");
  // For each open group: whether it holds a quantifier or an alternation so far.
  const open: boolean[] = [];
  for (let i = 0; i < plain.length; i++) {
    const char = plain.charAt(i);
    if (char === "(") {
      open.push(false);
      // the ? of a group's prefix (?: (?= (?<name> is syntax, not a quantifier
      if (plain.charAt(i + 1) === "?") i += 1;
    } else if (char === ")") {
      const risky = open.pop() ?? false;
      const quantified = QUANTIFIER.test(plain.slice(i + 1));
      if (risky && quantified) return true;
      if (open.length > 0 && (risky || quantified)) open[open.length - 1] = true;
    } else if ((char === "|" || QUANTIFIER.test(plain.slice(i))) && open.length > 0) {
      open[open.length - 1] = true;
    }
  }
  return false;
}

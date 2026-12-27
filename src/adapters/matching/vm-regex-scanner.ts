// The RegexScanner port over node:vm: the regex runs in a fresh context with a time limit, which
// V8 enforces even inside a backtracking match, so no user pattern stalls the server for longer
// (calibre-mcp #637). The guard in safe-regex.ts refuses the exponential cases first.
import { runInNewContext } from "node:vm";
import type { RegexScan, RegexScanner } from "../../app/ports/matching.js";
import type { TextMatch } from "../../domain/passages/passages.js";
import { err, ok } from "../../domain/kernel/result.js";
import type { PatternTimeout, SafeRegex } from "../../domain/passages/safe-regex.js";
import { unicodeWordSource } from "../../domain/passages/word-escapes.js";

// Collects [index, length] pairs inside the context, so the time limit covers the whole scan.
const SCAN = `
  const found = [];
  let more = false;
  for (const m of texts[0].matchAll(new RegExp(source, flags))) {
    if (m[0].length === 0) continue;
    if (found.length === max) { more = true; break; }
    found.push([m.index, m[0].length]);
  }
  ({ found, more });
`;

// Tests every text in one context under one time limit: a context per text cost 12.1 s for 30,000
// names (#451). Without g and y, test() starts each text from its beginning.
const MATCH_EACH = `
  const regex = new RegExp(source, flags.replaceAll(/[gy]/g, ""));
  const hits = [];
  for (let i = 0; i < texts.length; i++) if (regex.test(texts[i])) hits.push(i);
  hits;
`;

/** One script run in a fresh context: the globals it sees, and how its result is read back. */
interface ScriptRun<T> {
  script: string;
  regex: SafeRegex;
  texts: readonly string[];
  max?: number;
  readAs: (result: unknown) => T;
}

/** A {@link RegexScanner} that stops any scan after `timeoutMs`. */
export function createVmRegexScanner(timeoutMs = 1000): RegexScanner {
  /** The script's result, or the timeout as the pattern's failure. */
  function run<T>({ script, regex, texts, max, readAs }: ScriptRun<T>) {
    const globals = { source: unicodeWordSource(regex, texts), flags: regex.flags, texts, max };
    try {
      return ok(readAs(runInNewContext(script, globals, { timeout: timeoutMs })));
    } catch (error) {
      // The only expected failure: the pattern passed the guard. Not `instanceof Error`: the
      // error may come from another realm.
      if (
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        error.code === "ERR_SCRIPT_EXECUTION_TIMEOUT"
      ) {
        return err<PatternTimeout>({ code: "pattern_timeout", pattern: regex.source, seconds: timeoutMs / 1000 });
      }
      throw error;
    }
  }
  return {
    scan: (regex, text, maxMatches) => run({ script: SCAN, regex, texts: [text], max: maxMatches, readAs: read }),
    matchingIndexes: (regex, texts) => run({ script: MATCH_EACH, regex, texts, readAs: readIndexes }),
  };
}

/** The context's result back as matches. Its shape is fixed by SCAN; anything else is a bug. */
function read(result: unknown): RegexScan {
  if (typeof result !== "object" || result === null || !("found" in result) || !("more" in result)) {
    throw new TypeError("regex scan returned an unexpected shape");
  }
  const { found, more } = result;
  if (!Array.isArray(found) || typeof more !== "boolean") {
    throw new TypeError("regex scan returned an unexpected shape");
  }
  const matches = found.map((pair: unknown): TextMatch => {
    if (!Array.isArray(pair) || typeof pair[0] !== "number" || typeof pair[1] !== "number") {
      throw new TypeError("regex scan returned an unexpected match");
    }
    return { index: pair[0], length: pair[1] };
  });
  return { matches, more };
}

/** The context's indexes back as numbers. Their shape is fixed by MATCH_EACH; anything else is a bug. */
function readIndexes(result: unknown): number[] {
  if (!Array.isArray(result) || !result.every((index): index is number => typeof index === "number")) {
    throw new TypeError("regex match returned an unexpected shape");
  }
  return result;
}
